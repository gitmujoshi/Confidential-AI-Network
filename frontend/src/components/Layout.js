import React, { useMemo, useState } from 'react';
import {
  AppBar,
  Box,
  Drawer,
  IconButton,
  List,
  ListItem,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Toolbar,
  Typography,
  Badge,
  Button,
  Chip,
  Avatar,
  Stack,
  Tooltip,
  Divider,
} from '@mui/material';
import {
  Menu as MenuIcon,
  Dashboard,
  Storage,
  Description,
  People,
  Notifications,
  Logout,
  Security,
  Psychology,
  Biotech,
  Business,
  Add,
  CloudQueue,
  AccountTree,
  VerifiedUser,
} from '@mui/icons-material';
import { useNavigate, useLocation } from 'react-router-dom';
import { useQuery } from 'react-query';
import { useUser } from '../contexts/UserContext';
import api from '../services/api';

const drawerWidth = 264;

const roleChipSx = (role) => {
  const map = {
    TDP: { bg: '#EFF6FF', color: '#1E40AF', border: '#BFDBFE' },
    TDC: { bg: '#F0FDFA', color: '#0F766E', border: '#99F6E4' },
    TSP: { bg: '#F1F5F9', color: '#334155', border: '#CBD5E1' },
    CCRP: { bg: '#F1F5F9', color: '#334155', border: '#CBD5E1' },
    AppAdmin: { bg: '#FFF1F2', color: '#9F1239', border: '#FECDD3' },
    Auditor: { bg: '#F0F9FF', color: '#0369A1', border: '#BAE6FD' },
  };
  const c = map[role] || { bg: '#F1F5F9', color: '#475569', border: '#E2E8F0' };
  return {
    bgcolor: c.bg,
    color: c.color,
    border: `1px solid ${c.border}`,
    fontWeight: 700,
    height: 24,
    borderRadius: '7px',
    '& .MuiChip-label': { px: 1 },
  };
};

const BrandMark = ({ size = 34 }) => (
  <Box
    sx={{
      width: size,
      height: size,
      borderRadius: '9px',
      background: 'linear-gradient(135deg, #2563EB 0%, #0D9488 100%)',
      display: 'grid',
      placeItems: 'center',
      color: '#FFFFFF',
      boxShadow: '0 4px 12px rgba(37, 99, 235, 0.35)',
      flexShrink: 0,
    }}
  >
    <VerifiedUser sx={{ fontSize: Math.round(size * 0.56) }} />
  </Box>
);

const Layout = ({ children }) => {
  const navigate = useNavigate();
  const location = useLocation();
  const { currentUser, isTDC, isTDP, clearAuthData } = useUser();
  const [mobileOpen, setMobileOpen] = useState(false);

  const { data: notifications = [] } = useQuery(
    ['notifications', currentUser?.id],
    () =>
      currentUser?.id
        ? api.get(`/api/notifications/${currentUser.id}`).then((res) => res.data.notifications)
        : Promise.resolve([]),
    {
      refetchInterval: 30000,
      enabled: !!currentUser?.id,
    }
  );

  const unreadCount = notifications.filter((n) => !n.isRead).length;

  const navigationItems = useMemo(
    () => [
      { text: 'Dashboard', icon: <Dashboard fontSize="small" />, path: '/dashboard', group: 'Workspace' },
      { text: 'Datasets', icon: <Storage fontSize="small" />, path: '/datasets', group: 'Workspace' },
      { text: 'Contracts', icon: <Description fontSize="small" />, path: '/contracts', group: 'Workspace' },
      ...(isTDC
        ? [
            { text: 'Training', icon: <Psychology fontSize="small" />, path: '/tdc/training', group: 'Confidential Compute' },
            { text: 'Inference', icon: <Biotech fontSize="small" />, path: '/tdc/inference', group: 'Confidential Compute' },
            { text: 'CAN Jobs', icon: <Security fontSize="small" />, path: '/can/jobs', group: 'Confidential Compute' },
          ]
        : []),
      ...(currentUser?.partyType === 'TSP' || currentUser?.partyType === 'CCRP'
        ? [
            {
              text: 'Environments',
              icon: <CloudQueue fontSize="small" />,
              path: '/tsp/environments',
              group: 'Clean Room Infra',
            },
            {
              text: 'Infrastructure',
              icon: <Security fontSize="small" />,
              path: '/tsp/infrastructure',
              group: 'Clean Room Infra',
            },
            {
              text: 'Cloud Credentials',
              icon: <Security fontSize="small" />,
              path: '/tsp/cloud-credentials',
              group: 'Clean Room Infra',
            },
          ]
        : []),
      ...(currentUser?.partyType === 'AppAdmin'
        ? [{ text: 'Users', icon: <People fontSize="small" />, path: '/admin/users', group: 'Governance' }]
        : []),
      ...(currentUser?.partyType === 'Auditor' || currentUser?.partyType === 'AppAdmin'
        ? [
            {
              text: 'Auditor',
              icon: <AccountTree fontSize="small" />,
              path: '/auditor/dashboard',
              group: 'Governance',
            },
          ]
        : []),
      {
        text: 'Notifications',
        icon: <Notifications fontSize="small" />,
        path: '/notifications',
        group: 'Governance',
      },
      {
        text: 'Enterprise DID',
        icon: <Business fontSize="small" />,
        path: '/enterprise-did',
        group: 'Governance',
      },
    ],
    [currentUser?.partyType, isTDC]
  );

  const groupedItems = useMemo(() => {
    const groups = [];
    const map = new Map();
    for (const item of navigationItems) {
      if (!map.has(item.group)) {
        const bucket = { name: item.group, items: [] };
        map.set(item.group, bucket);
        groups.push(bucket);
      }
      map.get(item.group).items.push(item);
    }
    return groups;
  }, [navigationItems]);

  const pageTitle =
    navigationItems.find((item) => location.pathname === item.path || location.pathname.startsWith(`${item.path}/`))
      ?.text || 'Dashboard';

  const depaShort = currentUser?.depaId
    ? `${currentUser.depaId.split('-')[0]}-${currentUser.depaId.split('-')[1] || ''}`.replace(/-$/, '')
    : null;

  const handleLogout = async () => {
    await clearAuthData();
    navigate('/login');
  };

  const go = (path) => {
    navigate(path);
    setMobileOpen(false);
  };

  const drawer = (
    <Box
      sx={{
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        bgcolor: '#0B1220',
        color: '#E2E8F0',
        overflow: 'hidden',
      }}
    >
      {/* Brand header */}
      <Box sx={{ px: 2.25, pt: 2.5, pb: 2, flexShrink: 0 }}>
        <Stack direction="row" spacing={1.5} alignItems="center">
          <BrandMark size={36} />
          <Box sx={{ minWidth: 0 }}>
            <Typography
              sx={{
                fontWeight: 750,
                fontSize: '0.95rem',
                letterSpacing: '-0.02em',
                color: '#F8FAFC',
                lineHeight: 1.2,
              }}
            >
              Confidential AI
            </Typography>
            <Typography sx={{ fontSize: '0.7rem', color: '#94A3B8', mt: 0.25, letterSpacing: '0.02em' }}>
              Network Console
            </Typography>
          </Box>
        </Stack>
      </Box>

      <Divider sx={{ borderColor: 'rgba(148, 163, 184, 0.12)', mx: 2, mb: 1.5 }} />

      {/* Grouped navigation */}
      <Box className="can-scroll" sx={{ px: 1, pb: 1.5, flex: 1, minHeight: 0, overflowY: 'auto' }}>
        {groupedItems.map((group, groupIdx) => (
          <Box key={group.name} sx={{ mb: groupIdx === groupedItems.length - 1 ? 0 : 2 }}>
            <Typography
              variant="overline"
              sx={{
                px: 1.75,
                color: '#64748B',
                display: 'block',
                mb: 0.65,
                fontSize: '0.66rem',
                letterSpacing: '0.1em',
              }}
            >
              {group.name}
            </Typography>
            <List disablePadding>
              {group.items.map((item) => {
                const isActive =
                  location.pathname === item.path || location.pathname.startsWith(`${item.path}/`);
                return (
                  <ListItem key={item.text} disablePadding sx={{ mb: 0.35 }}>
                    <ListItemButton
                      selected={isActive}
                      onClick={() => go(item.path)}
                      sx={{
                        position: 'relative',
                        py: 0.9,
                        px: 1.4,
                        color: isActive ? '#FFFFFF' : '#94A3B8',
                        borderRadius: '9px',
                        '&::before': isActive
                          ? {
                              content: '""',
                              position: 'absolute',
                              left: 0,
                              top: '20%',
                              bottom: '20%',
                              width: 3,
                              borderRadius: '0 3px 3px 0',
                              bgcolor: '#3B82F6',
                            }
                          : undefined,
                        '&:hover': {
                          bgcolor: isActive ? 'rgba(37, 99, 235, 0.24)' : 'rgba(148, 163, 184, 0.08)',
                          color: '#F8FAFC',
                        },
                        '&.Mui-selected': {
                          bgcolor: 'rgba(37, 99, 235, 0.2)',
                          color: '#FFFFFF',
                          '&:hover': { bgcolor: 'rgba(37, 99, 235, 0.26)' },
                        },
                      }}
                    >
                      <ListItemIcon
                        sx={{
                          minWidth: 34,
                          color: isActive ? '#60A5FA' : '#64748B',
                        }}
                      >
                        {item.icon}
                      </ListItemIcon>
                      <ListItemText
                        primary={item.text}
                        primaryTypographyProps={{
                          fontSize: '0.84rem',
                          fontWeight: isActive ? 650 : 500,
                          letterSpacing: '-0.005em',
                        }}
                      />
                      {item.text === 'Notifications' && unreadCount > 0 && (
                        <Badge
                          badgeContent={unreadCount}
                          color="error"
                          sx={{ '& .MuiBadge-badge': { fontSize: '0.68rem', height: 18, minWidth: 18 } }}
                        />
                      )}
                    </ListItemButton>
                  </ListItem>
                );
              })}
            </List>
          </Box>
        ))}
      </Box>

      {/* Bottom quick actions & sign out */}
      <Box
        sx={{
          flexShrink: 0,
          bgcolor: 'rgba(15, 23, 42, 0.65)',
          borderTop: '1px solid rgba(148, 163, 184, 0.14)',
        }}
      >
        <Box sx={{ px: 2, pt: 1.75 }}>
          <Typography
            variant="overline"
            sx={{ color: '#64748B', display: 'block', mb: 1, fontSize: '0.65rem' }}
          >
            Quick actions
          </Typography>
          <Stack spacing={1}>
            {isTDC && (
              <Button
                fullWidth
                variant="contained"
                size="small"
                startIcon={<Add />}
                onClick={() => go('/contracts/create')}
                sx={{ justifyContent: 'flex-start' }}
              >
                Create contract
              </Button>
            )}
            <Button
              fullWidth
              variant="outlined"
              size="small"
              startIcon={<Storage />}
              onClick={() => go('/datasets')}
              sx={{
                justifyContent: 'flex-start',
                color: '#E2E8F0',
                bgcolor: 'rgba(255, 255, 255, 0.04)',
                borderColor: 'rgba(148, 163, 184, 0.22)',
                '&:hover': {
                  borderColor: 'rgba(96, 165, 250, 0.6)',
                  bgcolor: 'rgba(37, 99, 235, 0.12)',
                  color: '#FFFFFF',
                },
              }}
            >
              {isTDP ? 'My datasets' : 'Browse datasets'}
            </Button>
          </Stack>
        </Box>

        <Box sx={{ p: 1.75, mt: 0.75 }}>
          <Button
            fullWidth
            size="small"
            onClick={handleLogout}
            startIcon={<Logout fontSize="small" />}
            title="Logout"
            data-testid="logout-button"
            sx={{
              justifyContent: 'flex-start',
              color: '#94A3B8',
              '&:hover': { color: '#FDA4AF', bgcolor: 'rgba(244, 63, 94, 0.12)' },
            }}
          >
            Sign out
          </Button>
        </Box>
      </Box>
    </Box>
  );

  return (
    <Box sx={{ display: 'flex', height: '100%', minHeight: 0, overflow: 'hidden', bgcolor: 'background.default' }}>
      <AppBar
        position="fixed"
        sx={{
          width: { md: `calc(100% - ${drawerWidth}px)` },
          ml: { md: `${drawerWidth}px` },
        }}
      >
        <Toolbar sx={{ gap: { xs: 0.75, sm: 1.5 }, px: { xs: 1.5, sm: 3 }, minHeight: { xs: 60, sm: 66 } }}>
          <IconButton
            color="inherit"
            aria-label="open drawer"
            edge="start"
            onClick={() => setMobileOpen((v) => !v)}
            sx={{ display: { md: 'none' }, mr: 0.5 }}
          >
            <MenuIcon />
          </IconButton>

          <Box sx={{ flexGrow: 1, minWidth: 0 }}>
            <Typography
              variant="overline"
              sx={{ display: { xs: 'none', md: 'block' }, color: 'text.secondary', lineHeight: 1.1 }}
            >
              Confidential AI Network
            </Typography>
            <Typography
              variant="h6"
              component="div"
              noWrap
              sx={{ fontSize: '1.02rem', fontWeight: 750, letterSpacing: '-0.02em', color: 'text.primary' }}
            >
              {pageTitle}
            </Typography>
          </Box>

          {currentUser && (
            <Stack direction="row" spacing={1} alignItems="center">
              <Tooltip title="Notifications">
                <IconButton
                  onClick={() => navigate('/notifications')}
                  size="small"
                  sx={{
                    color: 'text.secondary',
                    border: '1px solid',
                    borderColor: 'divider',
                    borderRadius: '9px',
                    width: 34,
                    height: 34,
                    '&:hover': { bgcolor: '#F8FAFC', color: 'primary.main' },
                  }}
                >
                  <Badge badgeContent={unreadCount} color="error">
                    <Notifications fontSize="small" />
                  </Badge>
                </IconButton>
              </Tooltip>

              <Chip
                label={currentUser.partyType || 'User'}
                size="small"
                sx={{ ...roleChipSx(currentUser.partyType), display: { xs: 'none', sm: 'inline-flex' } }}
              />

              {depaShort && (
                <Chip
                  label={depaShort}
                  size="small"
                  variant="outlined"
                  title={currentUser.depaId}
                  sx={{
                    display: { xs: 'none', md: 'inline-flex' },
                    fontFamily: '"IBM Plex Mono", monospace',
                    fontSize: '0.7rem',
                    height: 24,
                    borderColor: 'divider',
                    bgcolor: '#F8FAFC',
                    color: 'text.secondary',
                  }}
                />
              )}

              <Tooltip title="Account profile">
                <Button
                  onClick={() => navigate('/profile')}
                  size="small"
                  sx={{
                    pl: 0.5,
                    pr: { xs: 0.5, lg: 1.25 },
                    py: 0.4,
                    minWidth: 'auto',
                    borderRadius: '999px',
                    border: '1px solid',
                    borderColor: 'divider',
                    bgcolor: '#FFFFFF',
                    color: 'text.primary',
                    '&:hover': { bgcolor: '#F8FAFC', borderColor: '#CBD5E1' },
                  }}
                >
                  <Avatar
                    sx={{
                      width: 28,
                      height: 28,
                      background: 'linear-gradient(135deg, #1D4ED8 0%, #0D9488 100%)',
                      fontSize: '0.78rem',
                      fontWeight: 700,
                      mr: { xs: 0, lg: 1 },
                    }}
                  >
                    {(currentUser.name || currentUser.email || 'U').charAt(0).toUpperCase()}
                  </Avatar>
                  <Typography
                    variant="body2"
                    sx={{
                      display: { xs: 'none', lg: 'block' },
                      maxWidth: 136,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                      fontWeight: 600,
                      fontSize: '0.82rem',
                      color: 'text.primary',
                    }}
                  >
                    {currentUser.name || currentUser.email}
                  </Typography>
                </Button>
              </Tooltip>
            </Stack>
          )}
        </Toolbar>
      </AppBar>

      <Box component="nav" sx={{ width: { md: drawerWidth }, flexShrink: { md: 0 } }}>
        <Drawer
          variant="temporary"
          open={mobileOpen}
          onClose={() => setMobileOpen(false)}
          ModalProps={{ keepMounted: true }}
          sx={{
            display: { xs: 'block', md: 'none' },
            '& .MuiDrawer-paper': { boxSizing: 'border-box', width: drawerWidth, maxWidth: '86vw' },
          }}
        >
          {drawer}
        </Drawer>
        <Drawer
          variant="permanent"
          open
          sx={{
            display: { xs: 'none', md: 'block' },
            '& .MuiDrawer-paper': { boxSizing: 'border-box', width: drawerWidth },
          }}
        >
          {drawer}
        </Drawer>
      </Box>

      <Box
        component="main"
        className="can-page-enter can-scroll"
        sx={{
          flexGrow: 1,
          minWidth: 0,
          height: '100%',
          overflow: 'auto',
          pt: { xs: '76px', md: '86px' },
          px: { xs: 1.5, sm: 2.5, md: 3.5 },
          pb: 6,
        }}
      >
        <Box sx={{ width: '100%', maxWidth: 1400, mx: 'auto' }}>{children}</Box>
      </Box>
    </Box>
  );
};

export default Layout;
