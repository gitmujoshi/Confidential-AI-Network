'use strict';

const express = require('express');
const db = require('../../models');
const { authenticateToken, logAuthEvent } = require('../../middleware/auth');

function createPasswordUpdateRouter({ keycloakService }) {
  const router = express.Router();

  router.post(
    '/first-login-password',
    logAuthEvent('FIRST_LOGIN_PASSWORD'),
    async (req, res) => {
      try {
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

        const user = await db.User.findOne({
          where: { email: email.toLowerCase(), isActive: true }
        });

        if (!user) {
          return res.status(401).json({ error: 'User not found', code: 'USER_NOT_FOUND' });
        }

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
          await keycloakService.updateUserPassword(user.iamUserId, newPassword);
          try {
            await keycloakService.removeRequiredAction(user.iamUserId, 'UPDATE_PASSWORD');
          } catch (actionError) {
            console.warn('⚠️ [First-Login] Could not remove required action:', actionError.message);
          }

          await db.User.update({ firstLogin: false }, { where: { id: user.id } });

          return res.json({
            message: 'Password updated successfully',
            success: true,
            firstLoginCompleted: true,
            note: 'You can now log in with your new password.'
          });
        } catch (kcError) {
          console.error('❌ Keycloak password update failed:', kcError.message);
          return res.status(500).json({
            error: 'Failed to update password in authentication system',
            code: 'PASSWORD_UPDATE_FAILED',
            details: 'Could not update password in Keycloak'
          });
        }
      } catch (error) {
        console.error('❌ First login password update error:', error.message);
        res.status(500).json({ error: 'Internal server error', code: 'INTERNAL_ERROR' });
      }
    }
  );

  router.post(
    '/update-password',
    authenticateToken,
    logAuthEvent('UPDATE_PASSWORD'),
    async (req, res) => {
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
          await keycloakService.authenticateUserWithPassword(localUser.email, currentPassword);
          await keycloakService.updateUserPassword(localUser.iamUserId, newPassword);

          if (localUser.firstLogin) {
            await db.User.update({ firstLogin: false }, { where: { id: localUser.id } });
          }

          return res.json({
            message: 'Password updated successfully',
            success: true,
            firstLoginCompleted: localUser.firstLogin,
            note: 'Password updated in Keycloak. You may need to log in again with your new password for security.'
          });
        } catch (_kcError) {
          return res.status(401).json({
            error: 'Current password is incorrect or Keycloak update failed',
            code: 'INVALID_CURRENT_PASSWORD'
          });
        }
      } catch (error) {
        console.error('❌ Password update error:', error.message);
        res.status(500).json({ error: 'Internal server error', code: 'INTERNAL_ERROR' });
      }
    }
  );

  return router;
}

module.exports = {
  createPasswordUpdateRouter
};
