'use strict';

const crypto = require('crypto');
const express = require('express');
const jwt = require('jsonwebtoken');
const { getJwtSecret } = require('../../config/secrets');
const { ethers } = require('ethers');
const db = require('../../models');
const { authenticateToken, authRateLimit, logAuthEvent } = require('../../middleware/auth');

function createDidWalletRouter({ didService }) {
  const router = express.Router();

  router.post('/verify-did', authenticateToken, logAuthEvent('VERIFY_DID'), async (req, res) => {
    try {
      const { did, signature, message } = req.body;
      const localUser = req.user.localUser;

      if (!did) {
        return res.status(400).json({ error: 'DID is required', code: 'DID_REQUIRED' });
      }
      if (!signature) {
        return res.status(400).json({
          error: 'Signature is required for DID verification',
          code: 'SIGNATURE_REQUIRED'
        });
      }
      if (!message) {
        return res.status(400).json({
          error: 'Message is required for DID verification',
          code: 'MESSAGE_REQUIRED'
        });
      }

      if (!didService.validateDIDFormat(did)) {
        return res.status(400).json({
          error: 'Invalid DID format',
          code: 'INVALID_DID_FORMAT',
          details: { supported: didService.supportedMethods, provided: did }
        });
      }

      const isAvailable = await didService.isDIDAvailable(did, db);
      if (!isAvailable) {
        return res.status(409).json({
          error: 'DID is already registered by another user',
          code: 'DID_ALREADY_EXISTS'
        });
      }

      const isVerified = await didService.verifyDIDOwnership(
        did,
        localUser.walletAddress,
        signature,
        message
      );

      if (isVerified) {
        await localUser.update({
          did,
          didSource: 'USER_PROVIDED',
          didVerified: true,
          didVerificationMethod: 'SIGNATURE_VERIFICATION'
        });
        return res.json({
          success: true,
          message: 'DID verified and linked successfully',
          did,
          didVerified: true,
          didSource: 'USER_PROVIDED'
        });
      }

      return res.status(400).json({
        error: 'DID ownership verification failed',
        code: 'DID_VERIFICATION_FAILED'
      });
    } catch (error) {
      console.error('❌ DID verification error:', error);
      res.status(500).json({
        error: 'DID verification failed',
        code: 'DID_VERIFICATION_ERROR',
        details: error.message
      });
    }
  });

  router.get('/did-info', authenticateToken, logAuthEvent('GET_DID_INFO'), async (req, res) => {
    try {
      const localUser = req.user.localUser;
      res.json({
        success: true,
        did: localUser.did,
        didSource: localUser.didSource,
        didVerified: localUser.didVerified,
        didVerificationMethod: localUser.didVerificationMethod,
        walletAddress: localUser.walletAddress,
        publicKey: localUser.publicKey
      });
    } catch (error) {
      console.error('❌ Get DID info error:', error);
      res.status(500).json({ error: 'Internal server error', code: 'INTERNAL_ERROR' });
    }
  });

  router.post('/wallet', authRateLimit, logAuthEvent('WALLET_LOGIN'), async (req, res) => {
    try {
      const { walletAddress, signature, nonce } = req.body;
      if (!walletAddress || !signature || !nonce) {
        return res.status(400).json({
          error: 'Wallet address, signature, and nonce are required',
          code: 'MISSING_WALLET_CREDENTIALS'
        });
      }

      if (!ethers.isAddress(walletAddress)) {
        return res.status(400).json({
          error: 'Invalid wallet address format',
          code: 'INVALID_WALLET_ADDRESS'
        });
      }

      const user = await db.User.findOne({
        where: { walletAddress: walletAddress.toLowerCase(), isActive: true }
      });

      if (!user) {
        return res.status(404).json({
          error: 'User not found. Please register first.',
          code: 'USER_NOT_FOUND'
        });
      }

      try {
        const message = `Sign this message to authenticate with Contract Management System. Nonce: ${nonce}`;
        const recoveredAddress = ethers.verifyMessage(message, signature);
        if (recoveredAddress.toLowerCase() !== walletAddress.toLowerCase()) {
          return res.status(401).json({ error: 'Invalid signature', code: 'INVALID_SIGNATURE' });
        }
      } catch (_signatureError) {
        return res.status(401).json({
          error: 'Signature verification failed',
          code: 'SIGNATURE_VERIFICATION_FAILED'
        });
      }

      await user.update({ lastLoginAt: new Date() });

      const token = jwt.sign(
        { userId: user.id, walletAddress: user.walletAddress, email: user.email },
        getJwtSecret(),
        { expiresIn: '24h' }
      );

      res.json({
        success: true,
        message: 'Login successful',
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          partyType: user.partyType,
          walletAddress: user.walletAddress,
          isRegistered: user.isRegistered,
          onboardingStatus: user.onboardingStatus,
          profileCompleted: user.profileCompleted,
          emailVerified: user.emailVerified
        },
        token
      });
    } catch (error) {
      console.error('❌ Wallet login error:', error);
      res.status(500).json({ error: 'Internal server error', code: 'INTERNAL_ERROR' });
    }
  });

  router.get('/nonce/:walletAddress', async (req, res) => {
    try {
      const { walletAddress } = req.params;
      if (!ethers.isAddress(walletAddress)) {
        return res.status(400).json({
          error: 'Invalid wallet address format',
          code: 'INVALID_WALLET_ADDRESS'
        });
      }
      const nonce = crypto.randomBytes(16).toString('hex');
      res.json({ nonce, walletAddress: walletAddress.toLowerCase() });
    } catch (error) {
      console.error('❌ Get nonce error:', error);
      res.status(500).json({ error: 'Internal server error', code: 'INTERNAL_ERROR' });
    }
  });

  return router;
}

module.exports = {
  createDidWalletRouter
};
