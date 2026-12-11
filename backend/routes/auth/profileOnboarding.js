'use strict';

const express = require('express');
const db = require('../../models');
const { authenticateToken, logAuthEvent } = require('../../middleware/auth');

function getNextSteps(localUser) {
  const steps = [];
  if (!localUser.emailVerified) {
    steps.push('Verify your email address');
  }
  if (!localUser.profileCompleted) {
    steps.push('Complete your profile information');
  }
  if (localUser.onboardingStatus === 'PENDING' || localUser.onboardingStatus === 'IN_PROGRESS') {
    steps.push('Complete the onboarding process');
  }
  if (localUser.onboardingStatus === 'COMPLETED' && !localUser.emailVerified) {
    steps.push('Verify your email to access all features');
  }
  return steps;
}

function createProfileOnboardingRouter({ keycloakService }) {
  const router = express.Router();

  router.get('/profile', authenticateToken, logAuthEvent('GET_PROFILE'), async (req, res) => {
    try {
      const localUser = req.user.localUser;
      res.json({
        user: {
          id: localUser.id,
          name: localUser.name,
          email: localUser.email,
          partyType: localUser.partyType,
          walletAddress: localUser.walletAddress,
          publicKey: localUser.publicKey,
          description: localUser.description,
          organization: localUser.organization,
          phoneNumber: localUser.phoneNumber,
          website: localUser.website,
          location: localUser.location,
          isRegistered: localUser.isRegistered,
          onboardingStatus: localUser.onboardingStatus,
          profileCompleted: localUser.profileCompleted,
          emailVerified: localUser.emailVerified,
          depaId: localUser.depaId,
          cloudProviders: localUser.cloudProviders || [],
          cloudAccount: localUser.cloudAccount || null
        }
      });
    } catch (error) {
      console.error('❌ Get profile error:', error);
      res.status(500).json({ error: 'Internal server error', code: 'INTERNAL_ERROR' });
    }
  });

  router.put('/profile', authenticateToken, logAuthEvent('UPDATE_PROFILE'), async (req, res) => {
    try {
      const localUser = req.user.localUser;
      const { name, description, organization, phoneNumber, website, location } = req.body;

      await localUser.update({
        name: name || localUser.name,
        description: description || localUser.description,
        organization: organization || localUser.organization,
        phoneNumber: phoneNumber || localUser.phoneNumber,
        website: website || localUser.website,
        location: location || localUser.location,
        profileCompleted: true
      });

      if (localUser.iamUserId) {
        try {
          await keycloakService.updateUser(localUser.iamUserId, {
            name: localUser.name,
            attributes: {
              walletAddress: [localUser.walletAddress],
              partyType: [localUser.partyType],
              publicKey: [localUser.publicKey],
              organization: [localUser.organization || ''],
              phoneNumber: [localUser.phoneNumber || ''],
              website: [localUser.website || ''],
              location: [localUser.location || ''],
              profileCompleted: ['true']
            }
          });
        } catch (keycloakError) {
          console.error('❌ Failed to update Keycloak user:', keycloakError);
        }
      }

      res.json({
        message: 'Profile updated successfully',
        user: {
          id: localUser.id,
          name: localUser.name,
          email: localUser.email,
          partyType: localUser.partyType,
          walletAddress: localUser.walletAddress,
          description: localUser.description,
          organization: localUser.organization,
          phoneNumber: localUser.phoneNumber,
          website: localUser.website,
          location: localUser.location,
          profileCompleted: localUser.profileCompleted
        }
      });
    } catch (error) {
      console.error('❌ Update profile error:', error);
      res.status(500).json({ error: 'Internal server error', code: 'INTERNAL_ERROR' });
    }
  });

  router.post(
    '/verify-email',
    authenticateToken,
    logAuthEvent('SEND_EMAIL_VERIFICATION'),
    async (req, res) => {
      try {
        const localUser = req.user.localUser;
        if (!localUser.iamUserId) {
          return res.status(400).json({
            error: 'User not integrated with IAM system',
            code: 'IAM_NOT_INTEGRATED'
          });
        }
        const result = await keycloakService.sendEmailVerification(localUser.iamUserId);
        res.json({
          message: result.message || 'Email verification sent successfully',
          email: localUser.email,
          method: result.method || 'keycloak'
        });
      } catch (error) {
        console.error('❌ Send email verification error:', error);
        res.status(500).json({
          error: 'Failed to send email verification',
          code: 'EMAIL_VERIFICATION_FAILED',
          details: error.message
        });
      }
    }
  );

  router.get('/verify-email/:token', logAuthEvent('VERIFY_EMAIL_TOKEN'), async (req, res) => {
    try {
      const { token } = req.params;
      if (!token) {
        return res.status(400).json({
          error: 'Verification token is required',
          code: 'TOKEN_REQUIRED'
        });
      }

      const user = await db.User.findOne({
        where: {
          emailVerificationToken: token,
          emailVerificationExpires: { [db.Sequelize.Op.gt]: new Date() }
        }
      });

      if (!user) {
        return res.status(400).json({
          error: 'Invalid or expired verification token',
          code: 'INVALID_TOKEN'
        });
      }

      await user.update({
        emailVerified: true,
        emailVerificationToken: null,
        emailVerificationExpires: null
      });

      await db.Notification.create({
        userId: user.id,
        type: 'EMAIL_VERIFIED',
        title: 'Email Verified',
        message: `Your email address ${user.email} has been successfully verified.`,
        isRead: false,
        metadata: { verificationDate: new Date().toISOString() }
      });

      res.json({
        success: true,
        message: 'Email verified successfully',
        email: user.email
      });
    } catch (error) {
      console.error('❌ Email verification error:', error);
      res.status(500).json({
        error: 'Email verification failed',
        code: 'VERIFICATION_FAILED',
        details: error.message
      });
    }
  });

  router.get(
    '/onboarding-status',
    authenticateToken,
    logAuthEvent('GET_ONBOARDING_STATUS'),
    async (req, res) => {
      try {
        const localUser = req.user.localUser;
        let keycloakStatus = null;
        if (localUser.iamUserId) {
          try {
            keycloakStatus = await keycloakService.getOnboardingStatus(localUser.iamUserId);
          } catch (keycloakError) {
            console.error('❌ Failed to get Keycloak onboarding status:', keycloakError);
          }
        }

        res.json({
          localStatus: {
            onboardingStatus: localUser.onboardingStatus,
            profileCompleted: localUser.profileCompleted,
            emailVerified: localUser.emailVerified
          },
          keycloakStatus,
          nextSteps: getNextSteps(localUser, keycloakStatus)
        });
      } catch (error) {
        console.error('❌ Get onboarding status error:', error);
        res.status(500).json({ error: 'Internal server error', code: 'INTERNAL_ERROR' });
      }
    }
  );

  router.post(
    '/complete-onboarding',
    authenticateToken,
    logAuthEvent('COMPLETE_ONBOARDING'),
    async (req, res) => {
      try {
        const localUser = req.user.localUser;
        if (!localUser.profileCompleted) {
          return res.status(400).json({
            error: 'Profile must be completed before finishing onboarding',
            code: 'PROFILE_INCOMPLETE'
          });
        }

        await localUser.update({ onboardingStatus: 'COMPLETED' });

        if (localUser.iamUserId) {
          try {
            await keycloakService.updateUser(localUser.iamUserId, {
              attributes: {
                onboardingCompleted: ['true'],
                onboardingCompletedAt: [new Date().toISOString()]
              }
            });
          } catch (keycloakError) {
            console.error('❌ Failed to update Keycloak onboarding status:', keycloakError);
          }
        }

        await db.Notification.create({
          userId: localUser.id,
          type: 'ONBOARDING_COMPLETED',
          title: 'Onboarding Completed',
          message: `Congratulations ${localUser.name}! Your onboarding is complete. You can now use all features of the platform.`,
          isRead: false,
          metadata: { completionDate: new Date().toISOString() }
        });

        res.json({
          message: 'Onboarding completed successfully',
          onboardingStatus: 'COMPLETED'
        });
      } catch (error) {
        console.error('❌ Complete onboarding error:', error);
        res.status(500).json({ error: 'Internal server error', code: 'INTERNAL_ERROR' });
      }
    }
  );

  return router;
}

module.exports = {
  createProfileOnboardingRouter,
  getNextSteps
};
