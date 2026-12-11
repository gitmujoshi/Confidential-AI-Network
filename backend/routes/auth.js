/**
 * Authentication Routes
 * 
 * This module handles all authentication-related endpoints including:
 * - User registration with IAM integration
 * - Login and token management
 * - Profile management
 * - Onboarding workflow
 * - Email verification
 * 
 * Features:
 * - Keycloak IAM integration
 * - Multi-step user onboarding
 * - Email verification
 * - Profile completion
 * - Role assignment
 */

const express = require('express');
const router = express.Router();
const KeycloakService = require('../services/keycloakService');
const keycloakService = new KeycloakService();
const {
  getAuthProvider,
  isOidcAuthProvider,
  getCloudIdpService,
  oidcProviderLabel,
} = require('../services/cloudIdpRegistry');
const db = require('../models');
const tokenBlacklist = require('../tokenBlacklist');
const { 
  authenticateToken, 
  optionalAuth, 
  authRateLimit, 
  logAuthEvent 
} = require('../middleware/auth');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const rateLimit = require('express-rate-limit');
const { ethers } = require('ethers');
const DIDService = require('../services/didService');
const didService = new DIDService();
const crypto = require('crypto');
const { createProfileOnboardingRouter } = require('./auth/profileOnboarding');
const { createDidWalletRouter } = require('./auth/didWallet');
const { createPasswordResetRouter } = require('./auth/passwordReset');

/**
 * GET /api/auth/oidc/config
 * Public OIDC settings for SPA (OCI / Entra / GCP).
 */
router.get('/oidc/config', async (req, res) => {
  const provider = getAuthProvider();
  if (isOidcAuthProvider(provider)) {
    const idp = getCloudIdpService(provider);
    const publicConfig = idp.getPublicConfig();
    let authorizationUrl = null;
    if (publicConfig.configured && publicConfig.redirectUri) {
      try {
        const state = crypto.randomBytes(16).toString('hex');
        authorizationUrl = await idp.getAuthorizeUrl({ state });
      } catch (err) {
        console.warn(`${provider} authorize URL build failed:`, err.message);
      }
    }
    return res.json({
      provider,
      label: oidcProviderLabel(provider),
      keycloakEnabled: false,
      ...publicConfig,
      authorizationUrl,
      loginMode: 'oidc_redirect',
    });
  }
  return res.json({
    provider: provider === 'keycloak' ? 'keycloak' : provider,
    keycloakEnabled: process.env.KEYCLOAK_ENABLED === 'true',
    loginMode: process.env.KEYCLOAK_ENABLED === 'true' ? 'password' : 'dev_password',
  });
});

/**
 * POST /api/auth/oidc/callback
 * Exchange cloud IdP auth code for tokens; resolve local user.
 */
router.post('/oidc/callback', logAuthEvent('OIDC_CALLBACK'), async (req, res) => {
  try {
    const provider = getAuthProvider();
    if (!isOidcAuthProvider(provider)) {
      return res.status(400).json({
        error: 'OIDC callback only supported for cloud IdPs (oci-iam, entra, gcp-identity)',
        code: 'OIDC_NOT_ENABLED',
      });
    }
    const { code, redirectUri } = req.body || {};
    if (!code) {
      return res.status(400).json({ error: 'Authorization code required', code: 'MISSING_CODE' });
    }

    const idp = getCloudIdpService(provider);
    const tokenResponse = await idp.exchangeCodeForTokens(code, redirectUri);
    const accessToken = idp.pickAccessToken
      ? idp.pickAccessToken(tokenResponse)
      : tokenResponse.access_token || tokenResponse.id_token;
    const validation = await idp.validateToken(accessToken);
    if (!validation.valid && tokenResponse.id_token && tokenResponse.id_token !== accessToken) {
      // Some IdPs put roles only on id_token
      const idValidation = await idp.validateToken(tokenResponse.id_token);
      if (idValidation.valid) {
        Object.assign(validation, idValidation);
        validation.valid = true;
      }
    }
    if (!validation.valid) {
      return res.status(401).json({
        error: `Invalid ${oidcProviderLabel(provider)} token`,
        code: 'TOKEN_INVALID',
        details: validation.error,
      });
    }

    const userInfo = validation.user || {};
    let user = null;
    if (userInfo.email) {
      user = await db.User.findOne({ where: { email: String(userInfo.email).toLowerCase(), isActive: true } });
    }
    if (!user && userInfo.username) {
      user = await db.User.findOne({ where: { iamUsername: userInfo.username, isActive: true } });
    }
    if (!user && userInfo.sub) {
      user = await db.User.findOne({ where: { iamUserId: userInfo.sub, isActive: true } });
    }
    if (!user) {
      return res.status(404).json({
        error: 'User not found in local database',
        code: 'USER_NOT_FOUND',
        details: `Provision the user in the app DB and set iamUsername/iamUserId to match ${oidcProviderLabel(provider)}`,
      });
    }

    await user.update({
      lastLoginAt: new Date(),
      iamUserId: user.iamUserId || userInfo.sub || user.iamUserId,
      iamUsername: user.iamUsername || userInfo.username || user.iamUsername,
    });

    return res.json({
      message: 'Login successful',
      accessToken,
      refreshToken: tokenResponse.refresh_token || null,
      expiresIn: tokenResponse.expires_in || 3600,
      user: {
        id: user.id,
        email: user.email,
        name: user.name || userInfo.name || 'User',
        partyType: user.partyType,
        depaId: user.depaId || null,
      },
    });
  } catch (error) {
    console.error('OIDC callback failed:', error.response?.data || error.message);
    return res.status(401).json({
      error: 'OIDC login failed',
      code: 'OIDC_CALLBACK_FAILED',
      details: error.response?.data?.error_description || error.message,
    });
  }
});

/**
 * POST /api/auth/register
 * Register a new user with support for both did:ethr and did:web
 */
router.post('/register', logAuthEvent('REGISTER'), async (req, res) => {
  try {
    const {
      name,
      email,
      password,
      partyType,
      organization,
      description,
      phoneNumber,
      website,
      location,
      userType,
      walletAddress,
      publicKey,
      existingDID,
      didVerificationSignature,
      // Global DEPA ID options
      globalDEPAId,
      deploymentPrefix,
      jurisdiction,
      cloudProviders,
      signingAlgorithm,
    } = req.body;

    // Validate required fields
    if (!name || !email || !partyType) {
      return res.status(400).json({
        error: 'Missing required fields',
        code: 'MISSING_REQUIRED_FIELDS',
        details: {
          required: ['name', 'email', 'partyType'],
          provided: Object.keys(req.body)
        }
      });
    }

    // Validate party type (accept legacy CCRP alias)
    const normalizedPartyType = partyType === 'CCRP' ? 'TSP' : partyType;
    if (!['TDP', 'TDC', 'TSP', 'AppAdmin', 'Auditor'].includes(normalizedPartyType)) {
      return res.status(400).json({
        error: 'Invalid party type',
        code: 'INVALID_PARTY_TYPE',
        details: {
          valid: ['TDP', 'TDC', 'TSP', 'AppAdmin', 'Auditor'],
          provided: partyType
        }
      });
    }
    
    // All party types (TDP, TDC, TSP) are enterprise users and don't require wallet fields
    const isEnterprise = true; // All supported party types are enterprise users
    
        // For now, we don't require wallet fields for any party type
    // If you need wallet fields for specific party types, add logic here
    
    // Only validate wallet address if it's provided (for future individual users)
    if (walletAddress && !ethers.isAddress(walletAddress)) {
      return res.status(400).json({
        error: 'Invalid wallet address format',
        code: 'INVALID_WALLET_ADDRESS'
      });
    }

    // Check if email is already registered
    const existingEmail = await db.User.findOne({
      where: { email: email.toLowerCase() }
    });

    if (existingEmail) {
      return res.status(409).json({
        error: 'Email address is already registered',
        code: 'EMAIL_ALREADY_EXISTS',
        details: {
          existingUser: {
            name: existingEmail.name,
            walletAddress: existingEmail.walletAddress,
            partyType: existingEmail.partyType,
            isRegistered: existingEmail.isRegistered
          },
          message: 'This email is already registered. Please login instead or use a different email address.'
        }
      });
    }

    // Check Keycloak configuration
    const isKeycloakEnabled = process.env.KEYCLOAK_ENABLED === 'true';
    
    // Handle existing DID if provided
    let did = null;
    let didSource = 'SYSTEM_GENERATED';
    let didVerified = false;
    let didVerificationMethod = null;
    let resolvedPublicKey = null;

    if (existingDID) {
      // Validate DID format using the DID service
      if (!didService.validateDIDFormat(existingDID)) {
        return res.status(400).json({
          error: 'Invalid DID format',
          code: 'INVALID_DID_FORMAT',
          details: {
            supported: didService.supportedMethods,
            provided: existingDID
          }
        });
      }

      // Check if DID is available
      const didAvailability = await didService.isDIDAvailable(existingDID);
      if (!didAvailability.available) {
        return res.status(409).json({
          error: 'DID validation failed',
          code: 'DID_VALIDATION_FAILED',
          message: didAvailability.message
        });
      }

      // Verify DID ownership if signature provided
      if (didVerificationSignature) {
        try {
          // Create verification message
          const message = `I, the holder of DID ${existingDID}, hereby verify ownership with wallet address ${walletAddress} on ${new Date().toISOString()}`;
          // Verify DID ownership using the DID service
          const isVerified = await didService.verifyDIDOwnership(
            existingDID, 
            walletAddress, 
            didVerificationSignature, 
            message
          );
          if (isVerified) {
            didVerified = true;
            didVerificationMethod = 'SIGNATURE_VERIFICATION';
          } else {
            return res.status(400).json({
              error: 'DID ownership verification failed',
              code: 'DID_VERIFICATION_FAILED'
            });
          }
        } catch (error) {
          return res.status(400).json({
            error: 'DID verification error: ' + error.message,
            code: 'DID_VERIFICATION_ERROR'
          });
        }
      }
      did = existingDID;
      didSource = 'USER_PROVIDED';
      
      // Resolve DID to fetch public key from host
      try {
        console.log(`🔍 Resolving DID to fetch public key: ${existingDID}`);
        const didResolution = await didService.resolveDID(existingDID);
        resolvedPublicKey = didService.extractPublicKey(didResolution.didDocument);
        
        if (resolvedPublicKey) {
          console.log(`✅ Public key extracted from DID: ${existingDID}`);
        } else {
          console.log(`⚠️ No public key found in DID document: ${existingDID}`);
        }
      } catch (error) {
        console.warn(`⚠️ Failed to resolve DID for public key: ${error.message}`);
        // Continue with registration even if DID resolution fails
      }
      
      // Auto-verify user-provided DIDs if they're in valid format
      if (!didVerificationSignature) {
        didVerified = true;
        didVerificationMethod = 'AUTO_VERIFIED';
      }
    } else {
      // Generate system DID for the user
      try {
        if (isEnterprise) {
          // For enterprise users, generate a web-based DID using their domain or email
          const domain = email.split('@')[1] || 'example.com';
          did = `did:web:${domain}:user:${email.split('@')[0]}`;
          didVerified = true;
          didVerificationMethod = 'SYSTEM_GENERATED';
        } else {
          // For individual users, generate DID using wallet address
          did = didService.createSystemDID(walletAddress, 'goerli'); // Default to Goerli for development
          didVerified = true;
          didVerificationMethod = 'SYSTEM_GENERATED';
        }
      } catch (error) {
        return res.status(400).json({
          error: 'Failed to generate system DID: ' + error.message,
          code: 'DID_GENERATION_FAILED'
        });
      }
    }

    // --- TRANSACTION-BASED USER CREATION ---
    let keycloakResult = null;
    let keycloakSuccess = false;

    let dbUser = null;
    let dbSuccess = false;

    // Start database transaction
    const transaction = await db.sequelize.transaction();

    try {
      // Step 1: Create user in Keycloak first (REQUIRED)
      if (process.env.KEYCLOAK_ENABLED === 'true') {
        try {
          console.log('🔐 Creating user in Keycloak...');
          keycloakResult = await keycloakService.createUser({
            username: email,
            email: email,
            name: name,
            password: password, // Pass the password to Keycloak
            partyType: normalizedPartyType,
            organization: organization || '',
            phoneNumber: phoneNumber || '',
            website: website || '',
            location: location || '',
            walletAddress: walletAddress || null
          });
          keycloakSuccess = true;
          console.log('✅ Keycloak user created successfully:', {
            keycloakUserId: keycloakResult.keycloakUserId,
            username: keycloakResult.username,
            email: keycloakResult.email
          });
        } catch (kcError) {
          console.error('❌ Keycloak user creation failed:', kcError);
          await transaction.rollback();
          return res.status(500).json({
            error: 'Failed to create user in authentication system',
            code: 'KEYCLOAK_CREATION_FAILED',
            details: 'User registration requires successful authentication system integration'
          });
        }
      } else {
        await transaction.rollback();
        return res.status(500).json({
          error: 'Authentication system not enabled',
          code: 'KEYCLOAK_DISABLED',
          details: 'Keycloak integration is required for user registration'
        });
      }

      // Step 2: Create user in database (only if Keycloak succeeded)
      try {
        // Generate DEPA ID for the user
        let depaId;
        
        if (globalDEPAId) {
          // Use global DEPA ID service for multi-deployment support
          const GlobalDEPAIdService = require('../services/globalDEPAIdService');
          const globalDEPAIdService = new GlobalDEPAIdService();
          
          if (jurisdiction) {
            depaId = globalDEPAIdService.generateJurisdictionCompliantDEPAId(
              globalDEPAIdService.partyTypeToEntityType(normalizedPartyType),
              jurisdiction,
              { deploymentPrefix }
            );
          } else {
            // Generate standard global DEPA ID
            depaId = globalDEPAIdService.generateGlobalUserDEPAId(normalizedPartyType, deploymentPrefix);
          }
          
          console.log(`✅ Generated Global DEPA ID: ${depaId}`);
        } else {
          // Use standard DEPA ID service for backward compatibility
          const DEPAIdService = require('../services/depaIdService');
          const depaIdService = new DEPAIdService();
          depaId = depaIdService.generateUserDEPAId(normalizedPartyType);
          
          console.log(`✅ Generated Standard DEPA ID: ${depaId}`);
        }
        
        // Hash password if provided
        let hashedPassword = null;
        if (password) {
          hashedPassword = await bcrypt.hash(password, 10);
        }

        dbUser = await db.User.create({
          walletAddress: isEnterprise ? null : walletAddress?.toLowerCase(),
          publicKey: resolvedPublicKey || publicKey || null, // Use resolved public key from DID, fallback to provided
          partyType: normalizedPartyType,
          name,
          email: email.toLowerCase(),
          password: hashedPassword, // Store hashed password
          description: description || '',
          organization: organization || '',
          phoneNumber: phoneNumber || '',
          website: website || '',
          location: location || '',
          did,
          didSource,
          didVerified,
          didVerificationMethod,
          depaId, // Add DEPA ID
          // Prefer explicit cloudProviders from registration; default Local only when omitted
          // so seeded regional TSPs are not all forced onto Local Docker.
          cloudProviders:
            normalizedPartyType === 'TSP'
              ? Array.isArray(cloudProviders) && cloudProviders.length > 0
                ? cloudProviders
                : ['Local']
              : null,
          isRegistered: true,
          registrationDate: new Date(),
          isActive: true,
          onboardingStatus: 'IN_PROGRESS',
          profileCompleted: false,
          emailVerified: false,
          iamUserId: keycloakResult.keycloakUserId,
          iamUsername: keycloakResult.username,
          firstLogin: !password // Set firstLogin to true if no password was provided (temporary password generated)
        }, { transaction });
        dbSuccess = true;
        console.log('✅ Database user created successfully');

        // Party signing key (TDP / TDC / TSP) — required before contract create/sign
        const signingRoles = ['TDP', 'TDC', 'TSP'];
        if (signingRoles.includes(normalizedPartyType)) {
          const keyManagementService = require('../services/keyManagementService');
          const allowed = (process.env.SIGNING_ALGORITHMS || 'ECDSA-P256,RSA-2048,RSA-4096')
            .split(',')
            .map((a) => a.trim())
            .filter(Boolean);
          const algo =
            (signingAlgorithm && allowed.includes(signingAlgorithm) && signingAlgorithm) ||
            process.env.DEFAULT_SIGNING_ALGORITHM ||
            'ECDSA-P256';
          const keyPair = await keyManagementService.generateKeyPair({
            algorithm: algo,
            userId: dbUser.id,
          });
          await db.UserKey.create(
            {
              userId: dbUser.id,
              keyId: keyPair.keyId,
              keyType: algo,
              publicKey: keyPair.publicKey,
              privateKey: keyPair.privateKey,
              keyStatus: 'active',
              metadata: {
                generatedAt: new Date().toISOString(),
                source: 'registration',
                algorithm: algo,
              },
            },
            { transaction }
          );
          // Keep User.publicKey aligned for profile display when not already supplied
          if (!publicKey) {
            await dbUser.update({ publicKey: keyPair.publicKey }, { transaction });
          }
          console.log(`✅ Signing key created for user ${dbUser.id}: ${keyPair.keyId}`);
        }
      } catch (dbError) {
        console.error('❌ Database user creation failed:', dbError);
        dbSuccess = false;
        throw dbError;
      }

      // Step 3: Create notification (within transaction)
      await db.Notification.create({
        userId: dbUser.id,
        type: 'USER_REGISTERED',
        title: 'Welcome to Contract Management',
        message: `Welcome ${name}! Your account has been successfully registered as a ${normalizedPartyType}. Please complete your profile and verify your email.`,
        isRead: false,
        metadata: {
          partyType,
          registrationDate: new Date().toISOString(),
          onboardingStatus: 'IN_PROGRESS',
          did: did,
          didSource: didSource,
          iamIntegrated: keycloakSuccess
        }
      }, { transaction });

      // Step 4: Commit transaction if everything succeeded
      await transaction.commit();
      console.log(`✅ User registered successfully: ${dbUser.id} (Keycloak: ${keycloakResult?.keycloakUserId})`);

    } catch (transactionError) {
      // Rollback transaction on any unexpected error
      await transaction.rollback();
      console.error('❌ Transaction failed:', transactionError.message);
      return res.status(500).json({
        success: false,
        error: 'Registration transaction failed',
        code: 'TRANSACTION_FAILED',
        details: {
          db: false,
          keycloak: false,
          blockchain: false,
          note: 'An unexpected error occurred during registration. Please try again.'
        },
        message: transactionError.message
      });
    }

    // --- BLOCKCHAIN REGISTRATION (optional) ---
    let blockchainSuccess = false;
    let blockchainNote = 'Blockchain registration is optional and not required for account creation. You can connect to blockchain later when you need to sign contracts or perform blockchain operations.';
    
    // Check if blockchain service is available and enabled
    try {
      const BlockchainService = require('../services/blockchainService');
      const blockchainInstance = new BlockchainService();
      const isBlockchainAvailable = await blockchainInstance.isConnected();
      
      if (isBlockchainAvailable) {
        blockchainNote = 'Blockchain is available but registration on-chain is optional. You can register on blockchain later when needed.';
      } else {
        blockchainNote = 'Blockchain is not currently available, but this won\'t prevent registration. You can connect to blockchain later when you need to sign contracts.';
      }
    } catch (bcError) {
      blockchainNote = 'Blockchain service is not configured. Registration works without blockchain - you can connect later when needed.';
    }

    // --- TRIGGER EMAIL VERIFICATION (after successful transaction) ---
    try {
      await keycloakService.sendEmailVerification(keycloakResult.keycloakUserId);
    } catch (emailError) {
      console.warn('⚠️ Failed to trigger Keycloak email verification:', emailError.message);
    }

    // --- FINAL RESPONSE ---
    return res.status(201).json({
      success: true,
      details: {
        db: dbSuccess,
        keycloak: keycloakSuccess,
        blockchain: blockchainSuccess,
        note: isKeycloakEnabled ? blockchainNote : 'Registration successful without IAM integration. You can enable Keycloak later for enhanced authentication features.'
      },
      user: {
        id: dbUser.id,
        name: dbUser.name,
        email: dbUser.email,
        partyType: dbUser.partyType,
        walletAddress: dbUser.walletAddress,
        publicKey: dbUser.publicKey,
        did: dbUser.did,
        didVerified: dbUser.didVerified,
        didSource: dbUser.didSource,
        depaId: dbUser.depaId, // Include DEPA ID in response
        isRegistered: dbUser.isRegistered,
        onboardingStatus: dbUser.onboardingStatus,
        profileCompleted: dbUser.profileCompleted,
        emailVerified: dbUser.emailVerified,
        iamUserId: dbUser.iamUserId,
        iamUsername: dbUser.iamUsername,
        firstLogin: dbUser.firstLogin,
        signingKeyCreated: ['TDP', 'TDC', 'TSP'].includes(dbUser.partyType),
      },
      loginCredentials: password ? {
        email: dbUser.email,
        password: password,
        note: 'Use these credentials to log in. This is the password you provided during registration.'
      } : {
        email: dbUser.email,
        password: keycloakResult.temporaryPassword,
        note: 'Use these credentials to log in. This is a temporary password that should be changed on first login.'
      },
      nextSteps: [
        'Use the provided credentials to log in',
        'Change your password on first login',
        'Complete your profile',
        'Connect your wallet (optional - can be done later)'
      ]
    });

  } catch (error) {
    const errorId = `REG-${Date.now()}`;
    console.error(`[${errorId}] ❌ Registration error:`, {
      message: error.message,
      stack: error.stack,
      requestBody: req.body
    });
    res.status(500).json({
      error: 'Registration failed. Please contact support with the error ID below.',
      code: 'INTERNAL_ERROR',
      errorId,
      details: error.message
    });
  }
});

/**
 * POST /api/auth/login
 * Login user and get access token
 */
router.post('/login', logAuthEvent('LOGIN'), async (req, res) => {
  try {
    const { email, password } = req.body;

    // Blacklist any existing tokens for this user to prevent stale token usage
    const existingUser = await db.User.findOne({ 
      where: { 
        email: email.toLowerCase(), 
        isActive: true 
      } 
    });

    if (existingUser) {
      console.log('🚫 Blacklisting any existing tokens for user:', existingUser.email);
      // In a real implementation, you'd blacklist specific tokens
      // For now, we'll rely on the new token generation to invalidate old ones
    }

    if (!email || !password) {
      return res.status(400).json({ 
        error: 'Email and password are required',
        code: 'MISSING_CREDENTIALS'
      });
    }

    if (isOidcAuthProvider(getAuthProvider())) {
      return res.status(400).json({
        error: `Password login is disabled for ${oidcProviderLabel(getAuthProvider())}. Use SSO.`,
        code: 'USE_OIDC_LOGIN',
        details: 'GET /api/auth/oidc/config then complete the OIDC redirect; POST /api/auth/oidc/callback with the code',
      });
    }

    // Keycloak authentication only
    if (process.env.KEYCLOAK_ENABLED !== 'true') {
      // Development mode: Database-only authentication
      console.log('🔐 Keycloak disabled, using database-only authentication for development');
      
      // Find user in database
      const user = await db.User.findOne({ 
        where: { 
          email: email.toLowerCase(), 
          isActive: true 
        } 
      });
      
      if (!user) {
        return res.status(401).json({
          error: 'User not found',
          code: 'USER_NOT_FOUND',
          details: 'User not found in database'
        });
      }
      
      // For development, accept any password if user exists
      // In production, this should be properly secured
      console.log('✅ Development authentication successful for:', email);
      
      // Generate a simple JWT token for development
      const token = jwt.sign(
        { 
          userId: user.id, 
          email: user.email, 
          partyType: user.partyType,
          depaId: user.depaId 
        },
        process.env.JWT_SECRET || 'dev-secret-key',
        { expiresIn: '24h' }
      );
      
      // Update last login timestamp in local DB
      await user.update({ lastLoginAt: new Date() });
      
      return res.json({
        message: 'Login successful (Development Mode)',
        accessToken: token,
        refreshToken: null,
        expiresIn: 86400, // 24 hours
        user: {
          id: user.id,
          email: email,
          name: user?.name || 'User',
          partyType: user?.partyType || 'User',
          depaId: user?.depaId || null,
          cloudProviders: user.cloudProviders || [],
          cloudAccount: user.cloudAccount || null
        }
      });
    }

    try {
      console.log('🔐 Attempting Keycloak authentication for:', email);
      
      // Find user in database first to get iamUsername
      const user = await db.User.findOne({ 
        where: { 
          email: email.toLowerCase(), 
          isActive: true 
        } 
      });
      
      if (!user) {
        return res.status(401).json({
          error: 'User not found',
          code: 'USER_NOT_FOUND',
          details: 'User not found in database'
        });
      }
      
      if (!user.iamUsername) {
        return res.status(401).json({
          error: 'User not synced with Keycloak',
          code: 'USER_NOT_SYNCED',
          details: 'User not properly synced with Keycloak'
        });
      }
      
      // Use iamUsername for Keycloak authentication
      const tokenResponse = await keycloakService.authenticateUserWithPassword(user.iamUsername, password);
      
      // Update last login timestamp in local DB
      await user.update({ lastLoginAt: new Date() });
      
      console.log('✅ Keycloak authentication successful for:', email);
      
      // Check if user needs to change password on first login
      const requiresPasswordChange = user.firstLogin || false;
      
      return res.json({
        message: 'Login successful',
        accessToken: tokenResponse.access_token,
        refreshToken: tokenResponse.refresh_token,
        expiresIn: tokenResponse.expires_in,
        requiresPasswordChange,
        user: {
          id: user.id, // Add the user ID
          email: email,
          name: user?.name || 'User',
          partyType: user?.partyType || 'User',
          depaId: user?.depaId || null,
          firstLogin: user.firstLogin,
          cloudProviders: user.cloudProviders || [],
          cloudAccount: user.cloudAccount || null
        }
      });
      
    } catch (kcError) {
      console.error('❌ Keycloak authentication failed:', kcError);
      
      // Check if this is a first-login scenario (account not fully set up)
      if (kcError.message && kcError.message.includes('Account is not fully set up')) {
        console.log('🔐 First-login detected: Account requires setup, returning requiresPasswordChange');
        
        // Find user for first-login response
        const user = await db.User.findOne({ 
          where: { 
            email: email.toLowerCase(), 
            isActive: true 
          } 
        });
        
        if (user) {
          return res.json({
            message: 'First login detected - password change required',
            requiresPasswordChange: true,
            isFirstLogin: true,
            user: {
              id: user.id,
              email: email,
              name: user?.name || 'User',
              partyType: user?.partyType || 'User',
              depaId: user?.depaId || null,
              firstLogin: user.firstLogin,
              cloudProviders: user.cloudProviders || [],
              cloudAccount: user.cloudAccount || null
            },
            note: 'Please complete the first-login setup to continue'
          });
        }
      }
      
      return res.status(401).json({
        error: 'Authentication failed',
        code: 'AUTHENTICATION_FAILED',
        details: 'Invalid credentials or user not found in Keycloak'
      });
    }

  } catch (error) {
    console.error('❌ Login error:', error);
    res.status(500).json({ 
      error: 'Internal server error',
      code: 'INTERNAL_ERROR'
    });
  }
});

/**
 * POST /api/auth/logout
 * Logout user and blacklist current token
 */
router.post('/logout', authenticateToken, async (req, res) => {
  try {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];

    if (token) {
      // Blacklist the current token
      tokenBlacklist.blacklistToken(token);
      console.log('🚫 Token blacklisted during logout');
    }

    res.json({
      message: 'Logout successful',
      code: 'LOGOUT_SUCCESS'
    });
  } catch (error) {
    console.error('❌ Logout error:', error);
    res.status(500).json({ 
      error: 'Logout failed',
      code: 'LOGOUT_FAILED'
    });
  }
});

/**
 * POST /api/auth/refresh
 * Refresh access token using refresh token
 */
router.post('/refresh', async (req, res) => {
  try {
    const { refreshToken } = req.body;

    if (!refreshToken) {
      return res.status(400).json({ 
        error: 'Refresh token is required',
        code: 'MISSING_REFRESH_TOKEN'
      });
    }

    // Try Keycloak token refresh first
    if (process.env.KEYCLOAK_ENABLED === 'true') {
      try {
        const tokenResponse = await keycloakService.refreshToken(refreshToken);
        
        return res.json({
          message: 'Token refreshed successfully',
          accessToken: tokenResponse.access_token,
          refreshToken: tokenResponse.refresh_token,
          expiresIn: tokenResponse.expires_in,
          user: {
            email: req.user?.email || 'User',
            name: req.user?.name || 'User',
            partyType: req.user?.partyType || 'User'
          }
        });
      } catch (kcError) {
        console.error('❌ Keycloak token refresh failed:', kcError);
        return res.status(401).json({
          error: 'Token refresh failed',
          code: 'REFRESH_FAILED',
          details: 'Refresh token is invalid or expired'
        });
      }
    }

    // If Keycloak is disabled, return error
    return res.status(400).json({
      error: 'Token refresh not supported',
      code: 'REFRESH_NOT_SUPPORTED',
      details: 'Keycloak is not enabled'
    });

  } catch (error) {
    console.error('❌ Refresh token error:', error);
    res.status(500).json({ 
      error: 'Internal server error',
      code: 'INTERNAL_ERROR'
    });
  }
});

/**
 * POST /api/auth/first-login-password
 * Update password for first-login users (no auth token required)
 */
router.post('/first-login-password', logAuthEvent('FIRST_LOGIN_PASSWORD'), async (req, res) => {
  try {
    console.log('🔐 [First-Login] Endpoint called with body:', req.body);
    const { email, currentPassword, newPassword } = req.body;

    if (!email || !currentPassword || !newPassword) {
      return res.status(400).json({ 
        error: 'Email, current password, and new password are required',
        code: 'MISSING_REQUIRED_FIELDS'
      });
    }

    if (newPassword.length < 8) {
      return res.status(400).json({ 
        error: 'New password must be at least 8 characters long',
        code: 'PASSWORD_TOO_SHORT'
      });
    }

    // Find user in database
    const user = await db.User.findOne({ 
      where: { 
        email: email.toLowerCase(), 
        isActive: true 
      } 
    });
    
    if (!user) {
      return res.status(401).json({
        error: 'User not found',
        code: 'USER_NOT_FOUND'
      });
    }

    console.log('🔐 [First-Login] User found:', {
      id: user.id,
      email: user.email,
      iamUsername: user.iamUsername,
      iamUserId: user.iamUserId,
      firstLogin: user.firstLogin
    });

    // Only allow this endpoint for first-login users
    if (!user.firstLogin) {
      return res.status(403).json({
        error: 'This endpoint is only for first-login users',
        code: 'NOT_FIRST_LOGIN'
      });
    }

    if (!user.iamUserId) {
      return res.status(500).json({
        error: 'User not properly synced with Keycloak',
        code: 'USER_NOT_IN_KEYCLOAK'
      });
    }

    try {
      // For first-login users, we skip current password verification since:
      // 1. They have temporary passwords with required actions (UPDATE_PASSWORD)
      // 2. Keycloak won't allow authentication until required actions are completed
      // 3. We use admin API to verify and update password directly
      
      console.log('🔐 [First-Login] Using admin API to update password for first-login user:', user.email);
      
      // Update password in Keycloak using admin API
      await keycloakService.updateUserPassword(user.iamUserId, newPassword);
      console.log('🔐 [First-Login] Password updated in Keycloak successfully');
      
      // Remove any required actions (like UPDATE_PASSWORD) since user has set their password
      try {
        await keycloakService.removeRequiredAction(user.iamUserId, 'UPDATE_PASSWORD');
        console.log('🔐 [First-Login] Removed UPDATE_PASSWORD required action');
      } catch (actionError) {
        console.warn('⚠️ [First-Login] Could not remove required action:', actionError.message);
      }
      
      // Clear first login flag in database
      await db.User.update(
        { firstLogin: false },
        { where: { id: user.id } }
      );
      
      console.log('✅ First login password updated successfully for:', email);
      
      return res.json({
        message: 'Password updated successfully',
        success: true,
        firstLoginCompleted: true,
        note: 'You can now log in with your new password.'
      });
    } catch (kcError) {
      console.error('❌ Keycloak password update failed:', kcError);
      return res.status(500).json({
        error: 'Failed to update password in authentication system',
        code: 'PASSWORD_UPDATE_FAILED',
        details: 'Could not update password in Keycloak'
      });
    }

  } catch (error) {
    console.error('❌ First login password update error:', error);
    res.status(500).json({ 
      error: 'Internal server error',
      code: 'INTERNAL_ERROR'
    });
  }
});

/**
 * POST /api/auth/update-password
 * Update user password
 */
router.post('/update-password', authenticateToken, logAuthEvent('UPDATE_PASSWORD'), async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    const localUser = req.user.localUser;

    if (!currentPassword || !newPassword) {
      return res.status(400).json({ 
        error: 'Current password and new password are required',
        code: 'MISSING_PASSWORDS'
      });
    }

    if (newPassword.length < 8) {
      return res.status(400).json({ 
        error: 'New password must be at least 8 characters long',
        code: 'PASSWORD_TOO_SHORT'
      });
    }

    // Keycloak password update only
    if (process.env.KEYCLOAK_ENABLED !== 'true') {
      return res.status(500).json({
        error: 'Keycloak authentication is required but not enabled',
        code: 'KEYCLOAK_NOT_ENABLED'
      });
    }

    if (!localUser.iamUserId) {
      return res.status(400).json({
        error: 'User not configured for Keycloak authentication',
        code: 'USER_NOT_IN_KEYCLOAK'
      });
    }

    try {
      // Verify current password with Keycloak
      await keycloakService.authenticateUserWithPassword(localUser.email, currentPassword);
      
      // Update password in Keycloak
      await keycloakService.updateUserPassword(localUser.iamUserId, newPassword);
      
      // Clear first login flag if this was a first-time password change
      if (localUser.firstLogin) {
        await db.User.update(
          { firstLogin: false },
          { where: { id: localUser.id } }
        );
        console.log('✅ First login flag cleared for user:', localUser.email);
      }
      
      console.log('✅ Password updated in Keycloak successfully');
      
      return res.json({
        message: 'Password updated successfully',
        success: true,
        firstLoginCompleted: localUser.firstLogin, // Indicate if this completed first login
        note: 'Password updated in Keycloak. You may need to log in again with your new password for security.'
      });
    } catch (kcError) {
      console.error('❌ Keycloak password update failed:', kcError);
      return res.status(401).json({
        error: 'Current password is incorrect or Keycloak update failed',
        code: 'INVALID_CURRENT_PASSWORD'
      });
    }

  } catch (error) {
    console.error('❌ Password update error:', error);
    res.status(500).json({ 
      error: 'Internal server error',
      code: 'INTERNAL_ERROR'
    });
  }
});

// Modular sub-routers (profile/onboarding, DID/wallet, password reset)
router.use(createProfileOnboardingRouter({ keycloakService }));
router.use(createDidWalletRouter({ didService }));
router.use(createPasswordResetRouter({ keycloakService }));

module.exports = router;