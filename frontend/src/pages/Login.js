import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useUser } from '../contexts/UserContext';
import { apiService } from '../services/api';
import {
  Box,
  TextField,
  Button,
  Typography,
  Alert,
  Paper,
  Accordion,
  AccordionSummary,
  AccordionDetails,
  Link,
  Stack,
  Divider,
} from '@mui/material';
import { ExpandMore, Code, ArrowForward, VerifiedUser, Lock, Shield, Hub } from '@mui/icons-material';

const Login = () => {
  const navigate = useNavigate();
  const { setUser } = useUser();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [formData, setFormData] = useState({
    email: '',
    password: '',
  });
  const [devResetToken, setDevResetToken] = useState('');
  const [devResetLink, setDevResetLink] = useState('');
  const [devLoading, setDevLoading] = useState(false);
  const [oidcConfig, setOidcConfig] = useState(null);

  useEffect(() => {
    const clearStaleTokens = async () => {
      const token = localStorage.getItem('authToken');
      if (token) {
        try {
          const response = await apiService.get('/api/auth/profile');
          if (localStorage.getItem('authToken') !== token) return;
          if (response.data.user) {
            navigate('/dashboard');
            return;
          }
        } catch (_) {
          // The profile call failed for this token. A newer login may already
          // have replaced it while the request was in flight.
          if (localStorage.getItem('authToken') !== token) return;
        }
        localStorage.removeItem('authToken');
        localStorage.removeItem('refreshToken');
        localStorage.removeItem('user');
        localStorage.removeItem('currentUser');
        sessionStorage.clear();
      }
    };
    clearStaleTokens();

    const loadOidc = async () => {
      try {
        const res = await apiService.get('/api/auth/oidc/config');
        setOidcConfig(res.data);
      } catch (_) {
        setOidcConfig({ provider: 'keycloak', loginMode: 'password' });
      }
    };
    loadOidc();
  }, [navigate]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('code');
    if (!code || !oidcConfig || oidcConfig.loginMode !== 'oidc_redirect') return;

    const finishOidc = async () => {
      try {
        setLoading(true);
        setError('');
        const redirectUri =
          oidcConfig.redirectUri || `${window.location.origin}/login`;
        const response = await apiService.post('/api/auth/oidc/callback', {
          code,
          redirectUri,
        });
        if (response.data.accessToken) {
          localStorage.setItem('authToken', response.data.accessToken);
          if (response.data.refreshToken) {
            localStorage.setItem('refreshToken', response.data.refreshToken);
          }
          setUser(response.data.user);
          window.history.replaceState({}, document.title, '/login');
          setSuccess('Login successful! Redirecting...');
          setTimeout(() => navigate('/dashboard'), 800);
        }
      } catch (err) {
        setError(
          'OCI Identity login failed: ' +
            (err.response?.data?.error || err.message)
        );
      } finally {
        setLoading(false);
      }
    };
    finishOidc();
  }, [oidcConfig, navigate, setUser]);

  const handleOidcLogin = () => {
    if (oidcConfig?.authorizationUrl) {
      window.location.href = oidcConfig.authorizationUrl;
      return;
    }
    setError(
      `${oidcConfig?.label || 'Cloud IdP'} is not fully configured (missing authority/client id/redirect URI).`
    );
  };

  const handleInputChange = (e) => {
    const { name, value } = e.target;
    setFormData((prev) => ({ ...prev, [name]: value }));
  };

  const handleGetDevResetToken = async () => {
    if (!formData.email.trim()) {
      setError('Please enter an email address first.');
      return;
    }
    try {
      setDevLoading(true);
      setError('');
      const response = await apiService.getDevResetToken(formData.email.trim());
      if (response.data.success) {
        const { token, minutesRemaining } = response.data;
        setDevResetToken(token);
        setDevResetLink(`http://localhost:3000/reset-password?token=${token}`);
        setSuccess(`Reset token retrieved! Expires in ${minutesRemaining} minutes.`);
      }
    } catch (err) {
      setError('Failed to get reset token: ' + (err.response?.data?.error || err.message));
    } finally {
      setDevLoading(false);
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!formData.email.trim() || !formData.password) {
      setError('Please fill in all fields.');
      return;
    }
    try {
      setLoading(true);
      setError('');
      localStorage.removeItem('authToken');
      localStorage.removeItem('refreshToken');
      localStorage.removeItem('user');
      localStorage.removeItem('currentUser');
      sessionStorage.clear();

      const response = await apiService.login({
        email: formData.email.trim(),
        password: formData.password,
      });

      if (response.data.accessToken || response.data.requiresPasswordChange) {
        const { user, accessToken, refreshToken, requiresPasswordChange } = response.data;
        if (accessToken) {
          localStorage.setItem('authToken', accessToken);
          if (refreshToken) localStorage.setItem('refreshToken', refreshToken);
        }
        setUser(user);
        if (requiresPasswordChange) {
          setSuccess('First login detected! Please set your new password...');
          setTimeout(() => {
            navigate('/first-login', {
              state: { user, temporaryPassword: formData.password },
            });
          }, 1000);
        } else {
          setSuccess('Login successful! Redirecting...');
          setTimeout(() => navigate('/dashboard'), 800);
        }
      } else {
        setError('Login failed: Invalid response from server.');
      }
    } catch (err) {
      setError('Login failed: ' + (err.response?.data?.error || err.message));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Box
      sx={{
        minHeight: '100vh',
        display: 'grid',
        gridTemplateColumns: { xs: '1fr', md: '1.05fr 0.95fr' },
      }}
    >
      {/* Brand panel — Midnight Slate security console */}
      <Box
        sx={{
          display: { xs: 'none', md: 'flex' },
          flexDirection: 'column',
          justifyContent: 'space-between',
          p: { md: 5, lg: 6 },
          color: '#E2E8F0',
          position: 'relative',
          overflow: 'hidden',
          background:
            'radial-gradient(circle at 80% 18%, rgba(37, 99, 235, 0.34), transparent 48%), radial-gradient(circle at 18% 88%, rgba(13, 148, 136, 0.22), transparent 42%), linear-gradient(150deg, #070C16 0%, #0B1220 48%, #132240 100%)',
          borderRight: '1px solid rgba(148, 163, 184, 0.14)',
        }}
      >
        <Stack direction="row" spacing={1.5} alignItems="center">
          <Box
            sx={{
              width: 40,
              height: 40,
              borderRadius: '11px',
              background: 'linear-gradient(135deg, #2563EB 0%, #0D9488 100%)',
              display: 'grid',
              placeItems: 'center',
              color: '#FFFFFF',
              boxShadow: '0 6px 18px rgba(37, 99, 235, 0.38)',
            }}
          >
            <VerifiedUser sx={{ fontSize: 22 }} />
          </Box>
          <Box>
            <Typography sx={{ fontWeight: 750, letterSpacing: '-0.02em', color: '#F8FAFC', fontSize: '1.05rem' }}>
              Confidential AI Network
            </Typography>
            <Typography sx={{ fontSize: '0.78rem', color: '#94A3B8' }}>
              Multi-party governed AI &amp; contract console
            </Typography>
          </Box>
        </Stack>

        <Box sx={{ maxWidth: 460 }}>
          <Typography
            variant="overline"
            sx={{
              color: '#60A5FA',
              letterSpacing: '0.12em',
              display: 'inline-block',
              mb: 1.5,
            }}
          >
            ZERO-TRUST CONFIDENTIAL COMPUTING
          </Typography>
          <Typography
            variant="h3"
            sx={{
              fontWeight: 800,
              letterSpacing: '-0.035em',
              mb: 2,
              color: '#F8FAFC',
              fontSize: { md: '2.15rem', lg: '2.5rem' },
              lineHeight: 1.15,
            }}
          >
            Contracts, provenance, and confidential training — in one console.
          </Typography>
          <Typography sx={{ color: '#CBD5E1', fontSize: '0.98rem', lineHeight: 1.65, mb: 3.5 }}>
            Negotiate Ricardian contracts, verify hardware attestation quotes, and run
            privacy-preserving training across TDC, TDP, TSP, and Auditor roles.
          </Typography>

          <Stack spacing={1.25}>
            {[
              { icon: <Lock sx={{ fontSize: 16, color: '#60A5FA' }} />, text: 'Hybrid Post-Quantum key release (X25519 + ML-KEM-768/1024)' },
              { icon: <Shield sx={{ fontSize: 16, color: '#2DD4BF' }} />, text: 'AMD SEV-SNP & Intel TDX hardware quote verification' },
              { icon: <Hub sx={{ fontSize: 16, color: '#93C5FD' }} />, text: 'Tamper-evident SCITT CCF & Merkle provenance ledger' },
            ].map((item) => (
              <Stack
                key={item.text}
                direction="row"
                spacing={1.25}
                alignItems="center"
                sx={{
                  px: 1.5,
                  py: 1,
                  borderRadius: '10px',
                  bgcolor: 'rgba(255, 255, 255, 0.04)',
                  border: '1px solid rgba(148, 163, 184, 0.14)',
                }}
              >
                {item.icon}
                <Typography sx={{ fontSize: '0.82rem', color: '#E2E8F0', fontWeight: 500 }}>
                  {item.text}
                </Typography>
              </Stack>
            ))}
          </Stack>
        </Box>

        <Typography sx={{ color: '#94A3B8', fontSize: '0.78rem' }}>
          Built for regulated AI collaboration · DEPA /v1 · SCITT CCF · NIST PQC
        </Typography>
      </Box>

      {/* Form panel */}
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          p: { xs: 3, sm: 5 },
          bgcolor: '#F4F7FB',
        }}
      >
        <Paper
          elevation={0}
          sx={{
            width: '100%',
            maxWidth: 430,
            p: { xs: 3, sm: 4 },
            border: '1px solid #E2E8F0',
            borderRadius: 4,
            boxShadow: '0 12px 36px rgba(15, 23, 42, 0.06)',
          }}
        >
          <Stack
            direction="row"
            spacing={1.25}
            alignItems="center"
            sx={{ display: { xs: 'flex', md: 'none' }, mb: 2.5 }}
          >
            <Box
              sx={{
                width: 32,
                height: 32,
                borderRadius: '9px',
                background: 'linear-gradient(135deg, #2563EB 0%, #0D9488 100%)',
                display: 'grid',
                placeItems: 'center',
                color: '#FFFFFF',
                boxShadow: '0 4px 12px rgba(37, 99, 235, 0.3)',
              }}
            >
              <VerifiedUser sx={{ fontSize: 18 }} />
            </Box>
            <Typography sx={{ fontWeight: 750, letterSpacing: '-0.02em', fontSize: '0.98rem' }}>
              Confidential AI Network
            </Typography>
          </Stack>
          <Typography variant="overline" color="primary" sx={{ fontWeight: 700 }}>
            Console Sign In
          </Typography>
          <Typography component="h1" variant="h4" sx={{ mt: 0.5, mb: 0.5, fontWeight: 800, letterSpacing: '-0.025em' }}>
            Welcome back
          </Typography>
          <Typography variant="body2" color="text.secondary" sx={{ mb: 3 }}>
            {oidcConfig?.loginMode === 'oidc_redirect'
              ? `Sign in with ${oidcConfig.label || oidcConfig.provider}`
              : 'Sign in to your account'}
          </Typography>

          {error && (
            <Alert severity="error" sx={{ mb: 2 }}>
              {error}
            </Alert>
          )}
          {success && (
            <Alert severity="success" sx={{ mb: 2 }}>
              {success}
            </Alert>
          )}

          {oidcConfig?.loginMode === 'oidc_redirect' ? (
            <Button
              fullWidth
              variant="contained"
              size="large"
              endIcon={<ArrowForward />}
              sx={{ mt: 1, mb: 1.5, py: 1.15 }}
              disabled={loading}
              onClick={handleOidcLogin}
            >
              {loading ? 'Signing in…' : `Sign in with ${oidcConfig.label || 'SSO'}`}
            </Button>
          ) : (
          <Box component="form" onSubmit={handleSubmit}>
            <TextField
              margin="dense"
              fullWidth
              id="email"
              label="Email Address"
              name="email"
              autoComplete="email"
              autoFocus
              value={formData.email}
              onChange={handleInputChange}
              required
              sx={{ mb: 1.5 }}
            />
            <TextField
              margin="dense"
              fullWidth
              name="password"
              label="Password"
              type="password"
              id="password"
              autoComplete="current-password"
              value={formData.password}
              onChange={handleInputChange}
              required
            />
            <Button
              type="submit"
              fullWidth
              variant="contained"
              size="large"
              endIcon={<ArrowForward />}
              sx={{ mt: 2.5, mb: 1.5, py: 1.15 }}
              disabled={loading}
            >
              {loading ? 'Signing in…' : 'Sign In'}
            </Button>
          </Box>
          )}

          <Stack
            direction="row"
            justifyContent="space-between"
            alignItems="center"
            spacing={1}
            sx={{ mt: 2, pt: 1.5, borderTop: '1px solid #F1F5F9' }}
          >
            <Button
              size="small"
              variant="text"
              onClick={() => navigate('/forgot-password')}
              sx={{ color: 'text.secondary', px: 0.5, whiteSpace: 'nowrap', fontSize: '0.82rem' }}
            >
              Forgot password?
            </Button>
            <Button
              size="small"
              variant="text"
              onClick={() => {
                localStorage.removeItem('authToken');
                localStorage.removeItem('refreshToken');
                localStorage.removeItem('user');
                localStorage.removeItem('currentUser');
                sessionStorage.clear();
                sessionStorage.setItem('navigatingToRegistration', 'true');
                setTimeout(() => navigate('/register'), 100);
              }}
              sx={{ fontWeight: 650, px: 0.5, whiteSpace: 'nowrap', fontSize: '0.82rem' }}
            >
              Create account →
            </Button>
          </Stack>

          {process.env.NODE_ENV === 'development' && (
            <>
              <Divider sx={{ my: 2.5 }} />
              <Accordion
                elevation={0}
                sx={{
                  border: '1px solid',
                  borderColor: 'divider',
                  '&:before': { display: 'none' },
                }}
              >
                <AccordionSummary expandIcon={<ExpandMore />}>
                  <Stack direction="row" spacing={1} alignItems="center">
                    <Code sx={{ fontSize: 18, color: 'text.secondary' }} />
                    <Typography variant="body2" color="text.secondary">
                      Dev: reset token
                    </Typography>
                  </Stack>
                </AccordionSummary>
                <AccordionDetails>
                  <Button
                    fullWidth
                    variant="outlined"
                    size="small"
                    onClick={handleGetDevResetToken}
                    disabled={devLoading || !formData.email}
                    sx={{ mb: 2 }}
                  >
                    {devLoading ? 'Getting token…' : 'Get reset token'}
                  </Button>
                  {devResetToken && (
                    <Box sx={{ p: 1.5, bgcolor: 'grey.50', borderRadius: 1 }}>
                      <Typography variant="caption" color="text.secondary" display="block">
                        Token
                      </Typography>
                      <Typography
                        variant="body2"
                        className="mono"
                        sx={{ fontSize: '0.72rem', wordBreak: 'break-all' }}
                      >
                        {devResetToken}
                      </Typography>
                      {devResetLink && (
                        <Link href={devResetLink} variant="caption" sx={{ mt: 1, display: 'inline-block' }}>
                          Open reset link
                        </Link>
                      )}
                    </Box>
                  )}
                </AccordionDetails>
              </Accordion>
            </>
          )}
        </Paper>
      </Box>
    </Box>
  );
};

export default Login;
