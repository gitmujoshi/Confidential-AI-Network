'use strict';

const crypto = require('crypto');
const express = require('express');
const db = require('../../models');
const { logAuthEvent } = require('../../middleware/auth');
const {
  getAuthProvider,
  isOidcAuthProvider,
  getCloudIdpService,
  oidcProviderLabel
} = require('../../services/cloudIdpRegistry');

function createOidcRouter() {
  const router = express.Router();

  router.get('/oidc/config', async (_req, res) => {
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
        loginMode: 'oidc_redirect'
      });
    }
    return res.json({
      provider: provider === 'keycloak' ? 'keycloak' : provider,
      keycloakEnabled: process.env.KEYCLOAK_ENABLED === 'true',
      loginMode: process.env.KEYCLOAK_ENABLED === 'true' ? 'password' : 'dev_password'
    });
  });

  router.post('/oidc/callback', logAuthEvent('OIDC_CALLBACK'), async (req, res) => {
    try {
      const provider = getAuthProvider();
      if (!isOidcAuthProvider(provider)) {
        return res.status(400).json({
          error: 'OIDC callback only supported for cloud IdPs (oci-iam, entra, gcp-identity)',
          code: 'OIDC_NOT_ENABLED'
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
          details: validation.error
        });
      }

      const userInfo = validation.user || {};
      let user = null;
      if (userInfo.email) {
        user = await db.User.findOne({
          where: { email: String(userInfo.email).toLowerCase(), isActive: true }
        });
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
          details: `Provision the user in the app DB and set iamUsername/iamUserId to match ${oidcProviderLabel(provider)}`
        });
      }

      await user.update({
        lastLoginAt: new Date(),
        iamUserId: user.iamUserId || userInfo.sub || user.iamUserId,
        iamUsername: user.iamUsername || userInfo.username || user.iamUsername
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
          depaId: user.depaId || null
        }
      });
    } catch (error) {
      console.error('OIDC callback failed:', error.response?.data || error.message);
      return res.status(401).json({
        error: 'OIDC login failed',
        code: 'OIDC_CALLBACK_FAILED',
        details: error.response?.data?.error_description || error.message
      });
    }
  });

  return router;
}

module.exports = {
  createOidcRouter
};
