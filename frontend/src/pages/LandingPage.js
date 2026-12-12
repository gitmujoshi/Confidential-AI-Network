import React, { useState, useEffect } from 'react';
import {
  Box,
  Container,
  Typography,
  Button,
  Grid,
  Card,
  CardContent,
  Paper,
  Chip,
  Divider,
  AppBar,
  Toolbar,
  Stack,
} from '@mui/material';
import {
  Security as SecurityIcon,
  Description as ContractIcon,
  Hub as CollaborationIcon,
  Gavel as RegulatoryIcon,
  Info as InfoIcon,
  ArrowForward as ArrowForwardIcon,
  CheckCircle as CheckCircleIcon,
  VerifiedUser as VerifiedUserIcon,
  Shield as ShieldIcon,
} from '@mui/icons-material';
import { useNavigate } from 'react-router-dom';
import apiService from '../services/api';

const LandingPage = () => {
  const navigate = useNavigate();
  const [depaConfig, setDepaConfig] = useState(null);
  const [depaConfigLoading, setDepaConfigLoading] = useState(true);
  const [depaConfigError, setDepaConfigError] = useState(null);

  useEffect(() => {
    fetchDEPAConfiguration();
  }, []);

  const fetchDEPAConfiguration = async () => {
    try {
      setDepaConfigLoading(true);
      setDepaConfigError(null);
      const response = await apiService.get('/api/depa/configuration');
      if (response.data && response.data.success) {
        setDepaConfig(response.data.config);
      } else {
        setDepaConfigError('Deployment metadata unavailable in offline preview');
      }
    } catch (_error) {
      setDepaConfigError('Deployment metadata unavailable in offline preview');
    } finally {
      setDepaConfigLoading(false);
    }
  };

  const handleLogin = () => navigate('/login');
  const handleSignup = () => navigate('/register');

  const features = [
    {
      icon: <SecurityIcon sx={{ fontSize: 22, color: '#1D4ED8' }} />,
      tint: '#EFF6FF',
      border: 'rgba(29, 78, 216, 0.16)',
      title: 'DEPA Entity Identity',
      description:
        'DEPA-aligned entity identifiers inspired by iSPIRT for privacy-preserving party verification and cross-organization federation.',
    },
    {
      icon: <ContractIcon sx={{ fontSize: 22, color: '#0F766E' }} />,
      tint: '#F0FDFA',
      border: 'rgba(15, 118, 110, 0.18)',
      title: 'Ricardian Contracts & SCITT',
      description:
        'Human-readable and cryptographically verifiable contracts anchored to a tamper-evident SCITT CCF provenance ledger.',
    },
    {
      icon: <CollaborationIcon sx={{ fontSize: 22, color: '#4338CA' }} />,
      tint: '#EEF2FF',
      border: 'rgba(67, 56, 202, 0.16)',
      title: 'Multi-Party Governance',
      description:
        'Role-isolated workflows for Training Data Consumers (TDC), Providers (TDP), Clean Room Providers (TSP), and Auditors.',
    },
    {
      icon: <RegulatoryIcon sx={{ fontSize: 22, color: '#B45309' }} />,
      tint: '#FFFBEB',
      border: 'rgba(180, 83, 9, 0.18)',
      title: 'Hardware-Attested Compute',
      description:
        'AMD SEV-SNP & Intel TDX quote verification paired with hybrid post-quantum key release (X25519 + ML-KEM-1024).',
    },
  ];

  const benefits = [
    'Hardware-enforced confidential clean rooms (SEV-SNP, TDX, H100 CC)',
    'Hybrid NIST Post-Quantum Cryptography (ML-KEM & ML-DSA)',
    'Owner-brokered key release — raw datasets never leave attested enclaves',
    'SCITT CCF & Merkle-verified audit receipts for regulators',
    'Role-based Keycloak OIDC federation & W3C Enterprise DIDs',
    'Configurable regulatory profiles (HIPAA, FedRAMP, SOC 2, CCPA, EU AI Act)',
  ];

  return (
    <Box
      sx={{
        minHeight: '100vh',
        bgcolor: 'background.default',
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      {/* Frosted Top Navigation */}
      <AppBar
        position="sticky"
        elevation={0}
        sx={{
          bgcolor: 'rgba(255, 255, 255, 0.88)',
          backdropFilter: 'blur(12px)',
          borderBottom: '1px solid #E2E8F0',
        }}
      >
        <Container maxWidth="lg">
          <Toolbar disableGutters sx={{ gap: { xs: 1, sm: 2 }, minHeight: { xs: 62, sm: 68 } }}>
            <Stack direction="row" spacing={1.25} alignItems="center" sx={{ flexGrow: 1, minWidth: 0 }}>
              <Box
                sx={{
                  width: 34,
                  height: 34,
                  borderRadius: '9px',
                  background: 'linear-gradient(135deg, #2563EB 0%, #0D9488 100%)',
                  display: 'grid',
                  placeItems: 'center',
                  color: '#FFFFFF',
                  boxShadow: '0 4px 12px rgba(37, 99, 235, 0.3)',
                  flexShrink: 0,
                }}
              >
                <VerifiedUserIcon sx={{ fontSize: 19 }} />
              </Box>
              <Typography
                variant="h6"
                noWrap
                sx={{
                  color: 'text.primary',
                  fontWeight: 750,
                  letterSpacing: '-0.02em',
                  fontSize: { xs: '0.95rem', sm: '1.1rem' },
                }}
              >
                Confidential AI Network
              </Typography>
            </Stack>
            <Button
              color="inherit"
              onClick={() => navigate('/demo/oci-scaffolds')}
              sx={{ display: { xs: 'none', sm: 'inline-flex' }, color: 'text.secondary', fontWeight: 600 }}
            >
              Product tour
            </Button>
            <Button color="inherit" onClick={handleLogin} sx={{ color: 'text.primary', fontWeight: 600 }}>
              Sign in
            </Button>
            <Button variant="contained" onClick={handleSignup}>
              Get started
            </Button>
          </Toolbar>
        </Container>
      </AppBar>

      {/* Executive Midnight Slate Hero */}
      <Box
        sx={{
          position: 'relative',
          color: '#F8FAFC',
          background:
            'radial-gradient(circle at 82% 18%, rgba(37, 99, 235, 0.32), transparent 46%), radial-gradient(circle at 14% 88%, rgba(13, 148, 136, 0.2), transparent 42%), linear-gradient(145deg, #070C16 0%, #0B1220 50%, #142444 100%)',
          borderBottom: '1px solid rgba(148, 163, 184, 0.14)',
        }}
      >
        <Container maxWidth="lg" sx={{ py: { xs: 7, md: 10 } }}>
          <Grid container spacing={{ xs: 5, md: 6 }} alignItems="center">
            <Grid item xs={12} md={7}>
              <Chip
                icon={<ShieldIcon sx={{ fontSize: 15, color: '#60A5FA !important' }} />}
                label="Zero-Trust Confidential AI · PQC Ready"
                size="small"
                sx={{
                  mb: 2.5,
                  bgcolor: 'rgba(37, 99, 235, 0.18)',
                  color: '#BFDBFE',
                  border: '1px solid rgba(96, 165, 250, 0.35)',
                  fontWeight: 650,
                  height: 28,
                }}
              />
              <Typography
                variant="h1"
                sx={{
                  fontWeight: 800,
                  letterSpacing: '-0.035em',
                  color: '#FFFFFF',
                  fontSize: { xs: '2.15rem', sm: '2.85rem', md: '3.25rem' },
                  lineHeight: 1.12,
                  mb: 2.25,
                }}
              >
                Governed AI training across organizations — without exposing raw data.
              </Typography>
              <Typography
                sx={{
                  color: '#CBD5E1',
                  fontSize: { xs: '0.98rem', md: '1.08rem' },
                  lineHeight: 1.65,
                  mb: 4,
                  maxWidth: 560,
                }}
              >
                Negotiate Ricardian contracts, enforce hardware-attested clean rooms, bind
                cryptographic provenance with SCITT, and orchestrate multi-party training across
                TDC, TDP, TSP, and Auditor roles.
              </Typography>
              <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
                <Button
                  variant="contained"
                  size="large"
                  endIcon={<ArrowForwardIcon />}
                  onClick={handleSignup}
                  sx={{ px: 3, py: 1.25 }}
                >
                  Create organization account
                </Button>
                <Button
                  variant="outlined"
                  size="large"
                  onClick={handleLogin}
                  sx={{
                    px: 3,
                    py: 1.25,
                    color: '#F8FAFC',
                    borderColor: 'rgba(226, 232, 240, 0.32)',
                    bgcolor: 'rgba(255, 255, 255, 0.05)',
                    '&:hover': {
                      borderColor: '#FFFFFF',
                      bgcolor: 'rgba(255, 255, 255, 0.12)',
                    },
                  }}
                >
                  Sign in to console
                </Button>
              </Stack>
            </Grid>

            {/* Glassmorphic Deployment Posture Card */}
            <Grid item xs={12} md={5}>
              <Paper
                elevation={0}
                sx={{
                  p: 3,
                  borderRadius: '16px',
                  bgcolor: 'rgba(15, 23, 42, 0.72)',
                  backdropFilter: 'blur(12px)',
                  border: '1px solid rgba(148, 163, 184, 0.2)',
                  color: '#F8FAFC',
                  boxShadow: '0 20px 44px rgba(0, 0, 0, 0.28)',
                }}
              >
                <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 2 }}>
                  <Stack direction="row" spacing={1} alignItems="center">
                    <InfoIcon sx={{ color: '#60A5FA', fontSize: 18 }} />
                    <Typography variant="subtitle2" sx={{ color: '#E2E8F0', fontWeight: 700 }}>
                      Deployment Posture
                    </Typography>
                  </Stack>
                  <Chip
                    label={depaConfig ? 'Live' : depaConfigLoading ? 'Syncing' : 'Standalone'}
                    size="small"
                    sx={{
                      height: 22,
                      fontSize: '0.68rem',
                      bgcolor: depaConfig ? 'rgba(16, 185, 129, 0.18)' : 'rgba(148, 163, 184, 0.18)',
                      color: depaConfig ? '#6EE7B7' : '#CBD5E1',
                      border: `1px solid ${depaConfig ? 'rgba(52, 211, 153, 0.35)' : 'rgba(148, 163, 184, 0.25)'}`,
                    }}
                  />
                </Stack>

                {depaConfigLoading ? (
                  <Typography variant="body2" sx={{ color: '#94A3B8', py: 3, textAlign: 'center' }}>
                    Loading deployment metadata...
                  </Typography>
                ) : depaConfig ? (
                  <Box>
                    <Grid container spacing={2} sx={{ mb: 2.25 }}>
                      {[
                        { label: 'Deployment ID', value: depaConfig.deploymentId },
                        { label: 'Region', value: depaConfig.region },
                        { label: 'Country', value: depaConfig.country },
                        { label: 'Jurisdiction', value: depaConfig.jurisdiction },
                      ].map((row) => (
                        <Grid item xs={6} key={row.label}>
                          <Typography sx={{ fontSize: '0.7rem', color: '#94A3B8', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                            {row.label}
                          </Typography>
                          <Typography sx={{ fontSize: '0.88rem', fontWeight: 650, color: '#F8FAFC', mt: 0.25 }}>
                            {row.value}
                          </Typography>
                        </Grid>
                      ))}
                    </Grid>
                    <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.75, mb: 2 }}>
                      {depaConfig.regulatoryFramework?.map((framework, index) => (
                        <Chip
                          key={index}
                          label={framework}
                          size="small"
                          sx={{
                            bgcolor: 'rgba(59, 130, 246, 0.16)',
                            color: '#BFDBFE',
                            border: '1px solid rgba(96, 165, 250, 0.28)',
                          }}
                        />
                      ))}
                    </Box>
                    <Box
                      sx={{
                        px: 1.5,
                        py: 1,
                        borderRadius: '8px',
                        bgcolor: 'rgba(2, 6, 23, 0.55)',
                        border: '1px solid rgba(148, 163, 184, 0.16)',
                      }}
                    >
                      <Typography sx={{ fontSize: '0.7rem', color: '#94A3B8', mb: 0.25 }}>
                        DEPA Identifier Schema
                      </Typography>
                      <Typography className="mono" sx={{ fontSize: '0.78rem', color: '#93C5FD' }}>
                        {depaConfig.depaIdFormat}
                      </Typography>
                    </Box>
                  </Box>
                ) : (
                  <Box>
                    <Grid container spacing={2} sx={{ mb: 2 }}>
                      {[
                        { label: 'Attestation', value: 'SEV-SNP / TDX' },
                        { label: 'Key Exchange', value: 'ML-KEM-1024' },
                        { label: 'Provenance', value: 'SCITT CCF' },
                        { label: 'Identity', value: 'DEPA + OIDC' },
                      ].map((row) => (
                        <Grid item xs={6} key={row.label}>
                          <Typography sx={{ fontSize: '0.7rem', color: '#94A3B8', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                            {row.label}
                          </Typography>
                          <Typography sx={{ fontSize: '0.88rem', fontWeight: 650, color: '#F8FAFC', mt: 0.25 }}>
                            {row.value}
                          </Typography>
                        </Grid>
                      ))}
                    </Grid>
                    <Typography variant="caption" sx={{ color: '#94A3B8', display: 'block' }}>
                      {depaConfigError || 'Connect backend API to inspect live deployment metadata.'}
                    </Typography>
                  </Box>
                )}
              </Paper>
            </Grid>
          </Grid>
        </Container>
      </Box>

      {/* Core Capabilities */}
      <Container maxWidth="lg" sx={{ py: { xs: 7, md: 9 } }}>
        <Box sx={{ textAlign: 'center', maxWidth: 640, mx: 'auto', mb: 5.5 }}>
          <Typography variant="overline" color="primary" sx={{ fontWeight: 750 }}>
            Platform Architecture
          </Typography>
          <Typography
            variant="h3"
            component="h2"
            sx={{ fontWeight: 800, letterSpacing: '-0.03em', mt: 0.75, mb: 1.25 }}
          >
            Built for regulated AI collaboration
          </Typography>
          <Typography variant="body1" color="text.secondary">
            End-to-end cryptographic assurance from contract negotiation to hardware-isolated model
            training and verifiable provenance receipts.
          </Typography>
        </Box>

        <Grid container spacing={3}>
          {features.map((feature, index) => (
            <Grid item xs={12} sm={6} md={3} key={index}>
              <Card
                sx={{
                  height: '100%',
                  transition: 'transform 180ms ease, box-shadow 180ms ease, border-color 180ms ease',
                  '&:hover': {
                    transform: 'translateY(-3px)',
                    borderColor: '#CBD5E1',
                    boxShadow: '0 14px 30px rgba(15, 23, 42, 0.08)',
                  },
                }}
              >
                <CardContent sx={{ p: 3 }}>
                  <Box
                    sx={{
                      width: 44,
                      height: 44,
                      borderRadius: '11px',
                      bgcolor: feature.tint,
                      border: `1px solid ${feature.border}`,
                      display: 'grid',
                      placeItems: 'center',
                      mb: 2.25,
                    }}
                  >
                    {feature.icon}
                  </Box>
                  <Typography variant="subtitle1" gutterBottom sx={{ fontWeight: 750 }}>
                    {feature.title}
                  </Typography>
                  <Typography variant="body2" color="text.secondary" sx={{ lineHeight: 1.6 }}>
                    {feature.description}
                  </Typography>
                </CardContent>
              </Card>
            </Grid>
          ))}
        </Grid>
      </Container>

      {/* Assurance & Schema Section */}
      <Box sx={{ bgcolor: '#FFFFFF', borderTop: '1px solid #E2E8F0', borderBottom: '1px solid #E2E8F0', py: { xs: 7, md: 9 } }}>
        <Container maxWidth="lg">
          <Grid container spacing={6} alignItems="center">
            <Grid item xs={12} md={6}>
              <Typography variant="overline" color="primary" sx={{ fontWeight: 750 }}>
                Zero-Trust Controls
              </Typography>
              <Typography
                variant="h3"
                component="h2"
                gutterBottom
                sx={{ fontWeight: 800, letterSpacing: '-0.03em', mt: 0.75, mb: 2 }}
              >
                Security verified in hardware, not policy PDFs
              </Typography>
              <Typography variant="body1" color="text.secondary" paragraph sx={{ mb: 3.5, lineHeight: 1.65 }}>
                Every participant receives a DEPA-aligned identifier and operates within strict
                cryptographic boundaries — ensuring data owners maintain revocation authority from
                dataset registration through model release.
              </Typography>
              <Stack spacing={1.5}>
                {benefits.map((benefit, index) => (
                  <Stack key={index} direction="row" spacing={1.5} alignItems="flex-start">
                    <CheckCircleIcon sx={{ color: 'success.main', fontSize: 19, mt: '2px', flexShrink: 0 }} />
                    <Typography variant="body2" sx={{ color: 'text.primary', fontWeight: 500 }}>
                      {benefit}
                    </Typography>
                  </Stack>
                ))}
              </Stack>
            </Grid>

            <Grid item xs={12} md={6}>
              <Paper
                elevation={0}
                sx={{
                  p: { xs: 3, sm: 4 },
                  borderRadius: '16px',
                  bgcolor: '#F8FAFC',
                  border: '1px solid #E2E8F0',
                }}
              >
                <Typography variant="overline" color="primary" sx={{ fontWeight: 750 }}>
                  Identity &amp; Transparency
                </Typography>
                <Typography variant="h5" gutterBottom sx={{ fontWeight: 750, mt: 0.5 }}>
                  DEPA ID &amp; SCITT CCF Ledger
                </Typography>
                <Typography variant="body2" color="text.secondary" paragraph sx={{ lineHeight: 1.6 }}>
                  Each registered organization is provisioned a canonical DEPA identifier bound to
                  Keycloak OIDC claims and optional Enterprise DID credentials:
                </Typography>
                <Box
                  sx={{
                    p: 2,
                    bgcolor: '#0B1220',
                    color: '#93C5FD',
                    borderRadius: '10px',
                    border: '1px solid #1E293B',
                    mb: 2.5,
                  }}
                >
                  <Typography className="mono" sx={{ fontSize: '0.84rem' }}>
                    {depaConfig?.depaIdFormat || 'US-EAST-{ENTITY_TYPE}-{UUID}'}
                  </Typography>
                </Box>
                <Typography variant="body2" color="text.secondary" paragraph sx={{ lineHeight: 1.6 }}>
                  <strong>Tamper-evident provenance:</strong> Every contract ratification, dataset
                  grant, attestation verification, and training job output is recorded as a signed
                  SCITT statement for independent audit replay.
                </Typography>
                <Button
                  variant="contained"
                  fullWidth
                  size="large"
                  endIcon={<ArrowForwardIcon />}
                  onClick={handleSignup}
                  sx={{ mt: 1 }}
                >
                  Provision your DEPA ID
                </Button>
              </Paper>
            </Grid>
          </Grid>
        </Container>
      </Box>

      {/* Bottom Executive CTA */}
      <Box
        sx={{
          color: '#F8FAFC',
          py: { xs: 7, md: 8 },
          background:
            'radial-gradient(circle at 80% 20%, rgba(37, 99, 235, 0.34), transparent 50%), linear-gradient(135deg, #0B1220 0%, #15284D 100%)',
        }}
      >
        <Container maxWidth="md" sx={{ textAlign: 'center' }}>
          <Typography
            variant="h3"
            component="h2"
            gutterBottom
            sx={{ fontWeight: 800, letterSpacing: '-0.03em', color: '#FFFFFF' }}
          >
            Ready to launch your confidential AI workspace?
          </Typography>
          <Typography sx={{ color: '#CBD5E1', fontSize: '1.02rem', mb: 4, maxWidth: 560, mx: 'auto' }}>
            Onboard your organization as a Data Provider, Data Consumer, Clean Room Provider, or
            independent Auditor.
          </Typography>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5} justifyContent="center">
            <Button
              variant="contained"
              size="large"
              endIcon={<ArrowForwardIcon />}
              onClick={handleSignup}
              sx={{
                bgcolor: '#FFFFFF',
                backgroundImage: 'none',
                color: '#0F172A',
                px: 3.5,
                '&:hover': { bgcolor: '#F1F5F9', backgroundImage: 'none' },
              }}
            >
              Create Account
            </Button>
            <Button
              variant="outlined"
              size="large"
              onClick={handleLogin}
              sx={{
                borderColor: 'rgba(226, 232, 240, 0.4)',
                color: '#FFFFFF',
                px: 3.5,
                '&:hover': { borderColor: '#FFFFFF', bgcolor: 'rgba(255, 255, 255, 0.1)' },
              }}
            >
              Sign In
            </Button>
          </Stack>
        </Container>
      </Box>

      {/* Clean Footer */}
      <Box sx={{ bgcolor: '#F8FAFC', borderTop: '1px solid #E2E8F0', py: 4, mt: 'auto' }}>
        <Container maxWidth="lg">
          <Stack
            direction={{ xs: 'column', sm: 'row' }}
            justifyContent="space-between"
            alignItems={{ xs: 'flex-start', sm: 'center' }}
            spacing={2}
          >
            <Box>
              <Typography variant="subtitle1" sx={{ fontWeight: 750, color: 'text.primary' }}>
                Confidential AI Network
              </Typography>
              <Typography variant="body2" color="text.secondary">
                Governed multi-party confidential computing · DEPA · SCITT CCF · NIST PQC
              </Typography>
            </Box>
            <Stack direction="row" spacing={1}>
              <Button size="small" onClick={handleLogin}>
                Sign in
              </Button>
              <Button size="small" onClick={handleSignup}>
                Register
              </Button>
              <Button size="small" onClick={() => navigate('/demo/oci-scaffolds')}>
                OCI Tour
              </Button>
            </Stack>
          </Stack>
          <Divider sx={{ my: 2.5 }} />
          <Typography variant="caption" color="text.secondary" sx={{ display: 'block', textAlign: 'center' }}>
            © 2026 Confidential AI Network. All rights reserved.
          </Typography>
        </Container>
      </Box>
    </Box>
  );
};

export default LandingPage;
