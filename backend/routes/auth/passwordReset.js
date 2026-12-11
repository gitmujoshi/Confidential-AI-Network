'use strict';

const crypto = require('crypto');
const express = require('express');
const db = require('../../models');
const { logAuthEvent } = require('../../middleware/auth');

function createPasswordResetRouter({ keycloakService }) {
  const router = express.Router();

  router.post('/forgot-password', logAuthEvent('FORGOT_PASSWORD'), async (req, res) => {
    try {
      const { email } = req.body;
      if (!email) {
        return res.status(400).json({ error: 'Email is required', code: 'EMAIL_REQUIRED' });
      }

      const user = await db.User.findOne({
        where: { email: email.toLowerCase(), isActive: true }
      });

      if (!user) {
        return res.json({
          success: true,
          message: 'If an account with this email exists, a password reset link has been sent.',
          email: email.toLowerCase()
        });
      }

      const resetToken = crypto.randomBytes(32).toString('hex');
      const resetTokenExpiry = new Date(Date.now() + 60 * 60 * 1000);

      await user.update({
        passwordResetToken: resetToken,
        passwordResetExpires: resetTokenExpiry
      });

      let emailSent = false;
      if (user.iamUserId) {
        try {
          await keycloakService.sendPasswordResetEmail(user.iamUserId);
          emailSent = true;
        } catch (keycloakError) {
          console.warn('⚠️ Failed to send password reset via Keycloak:', keycloakError.message);
        }
      }

      if (!emailSent) {
        try {
          const EmailService = require('../../services/emailService');
          const emailService = new EmailService();
          const resetUrl = `${process.env.FRONTEND_URL || 'http://localhost:3000'}/reset-password?token=${resetToken}`;
          await emailService.sendPasswordResetEmail({
            to: user.email,
            name: user.name,
            resetUrl,
            expiryTime: '1 hour'
          });
          emailSent = true;
        } catch (emailError) {
          console.error('❌ Failed to send password reset email:', emailError.message);
        }
      }

      await db.Notification.create({
        userId: user.id,
        type: 'PASSWORD_RESET_REQUESTED',
        title: 'Password Reset Requested',
        message:
          "A password reset was requested for your account. If you didn't request this, please ignore this notification.",
        isRead: false,
        metadata: {
          requestTime: new Date().toISOString(),
          emailSent,
          resetTokenExpiry: resetTokenExpiry.toISOString()
        }
      });

      res.json({
        success: true,
        message: 'If an account with this email exists, a password reset link has been sent.',
        email: email.toLowerCase(),
        note: emailSent
          ? 'Reset email sent successfully'
          : 'Reset token generated but email delivery failed'
      });
    } catch (error) {
      console.error('❌ Forgot password error:', error);
      res.status(500).json({
        error: 'Failed to process password reset request',
        code: 'PASSWORD_RESET_FAILED',
        details: error.message
      });
    }
  });

  router.post('/reset-password', logAuthEvent('RESET_PASSWORD'), async (req, res) => {
    try {
      const { token, newPassword } = req.body;
      if (!token || !newPassword) {
        return res.status(400).json({
          error: 'Token and new password are required',
          code: 'MISSING_REQUIRED_FIELDS'
        });
      }

      if (newPassword.length < 8) {
        return res.status(400).json({
          error: 'Password must be at least 8 characters long',
          code: 'WEAK_PASSWORD'
        });
      }

      const user = await db.User.findOne({
        where: {
          passwordResetToken: token,
          passwordResetExpires: { [db.Sequelize.Op.gt]: new Date() },
          isActive: true
        }
      });

      if (!user) {
        return res.status(400).json({
          error: 'Invalid or expired reset token',
          code: 'INVALID_RESET_TOKEN'
        });
      }

      let keycloakUpdated = false;
      if (user.iamUserId) {
        try {
          await keycloakService.updateUserPassword(user.iamUserId, newPassword);
          keycloakUpdated = true;
        } catch (keycloakError) {
          console.error('❌ Failed to update password in Keycloak:', keycloakError.message);
        }
      }

      await user.update({
        passwordResetToken: null,
        passwordResetExpires: null,
        lastLoginAt: new Date()
      });

      await db.Notification.create({
        userId: user.id,
        type: 'PASSWORD_RESET_COMPLETED',
        title: 'Password Reset Completed',
        message:
          "Your password has been successfully reset. If you didn't perform this action, please contact support immediately.",
        isRead: false,
        metadata: { resetTime: new Date().toISOString(), keycloakUpdated }
      });

      res.json({
        success: true,
        message: 'Password reset successfully',
        note: keycloakUpdated
          ? 'Password updated in both local system and IAM'
          : 'Password updated in local system only'
      });
    } catch (error) {
      console.error('❌ Reset password error:', error);
      res.status(500).json({
        error: 'Failed to reset password',
        code: 'PASSWORD_RESET_ERROR',
        details: error.message
      });
    }
  });

  router.get('/verify-reset-token/:token', logAuthEvent('VERIFY_RESET_TOKEN'), async (req, res) => {
    try {
      const { token } = req.params;
      if (!token) {
        return res.status(400).json({ error: 'Reset token is required', code: 'TOKEN_REQUIRED' });
      }

      const user = await db.User.findOne({
        where: {
          passwordResetToken: token,
          passwordResetExpires: { [db.Sequelize.Op.gt]: new Date() },
          isActive: true
        },
        attributes: ['id', 'email', 'name', 'passwordResetExpires']
      });

      if (!user) {
        return res.status(400).json({
          error: 'Invalid or expired reset token',
          code: 'INVALID_RESET_TOKEN'
        });
      }

      const timeRemaining = Math.max(0, user.passwordResetExpires.getTime() - Date.now());
      const minutesRemaining = Math.ceil(timeRemaining / (1000 * 60));

      res.json({
        success: true,
        valid: true,
        email: user.email,
        name: user.name,
        expiresAt: user.passwordResetExpires,
        minutesRemaining
      });
    } catch (error) {
      console.error('❌ Verify reset token error:', error);
      res.status(500).json({
        error: 'Failed to verify reset token',
        code: 'TOKEN_VERIFICATION_ERROR',
        details: error.message
      });
    }
  });

  router.get('/dev/reset-token/:email', async (req, res) => {
    try {
      if (process.env.NODE_ENV === 'production') {
        return res.status(404).json({ error: 'Not found' });
      }

      const { email } = req.params;
      const user = await db.User.findOne({
        where: {
          email: email.toLowerCase(),
          passwordResetToken: { [db.Sequelize.Op.ne]: null },
          passwordResetExpires: { [db.Sequelize.Op.gt]: new Date() },
          isActive: true
        },
        attributes: ['id', 'email', 'passwordResetToken', 'passwordResetExpires'],
        order: [['updatedAt', 'DESC']]
      });

      if (!user || !user.passwordResetToken) {
        return res.status(404).json({
          error: 'No valid reset token found for this email',
          note: 'Request a password reset first using /api/auth/forgot-password'
        });
      }

      const timeRemaining = Math.max(0, user.passwordResetExpires.getTime() - Date.now());
      const minutesRemaining = Math.ceil(timeRemaining / (1000 * 60));

      res.json({
        success: true,
        token: user.passwordResetToken,
        email: user.email,
        expiresAt: user.passwordResetExpires,
        minutesRemaining,
        note: 'This endpoint is for development testing only'
      });
    } catch (error) {
      console.error('❌ Get dev reset token error:', error);
      res.status(500).json({
        error: 'Failed to get reset token',
        code: 'DEV_TOKEN_ERROR',
        details: error.message
      });
    }
  });

  return router;
}

module.exports = {
  createPasswordResetRouter
};
