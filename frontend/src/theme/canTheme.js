import { createTheme } from '@mui/material/styles';

/**
 * Canonical Material UI theme for the Confidential AI Network portal.
 * Extracted from App.js so routing and visual design tokens evolve independently.
 */
export const canTheme = createTheme({
  shape: { borderRadius: 8 },
  palette: {
    mode: 'light',
    primary: {
      main: '#0d6efd',
      dark: '#0a58ca',
      light: '#6ea8fe',
      contrastText: '#ffffff',
    },
    secondary: {
      main: '#3d4a5c',
      dark: '#243042',
      light: '#6b7789',
    },
    success: { main: '#0f6e56' },
    warning: { main: '#9a6700' },
    error: { main: '#b42318' },
    info: { main: '#0d6efd' },
    background: {
      default: '#f8f9fa',
      paper: '#ffffff',
    },
    text: {
      primary: '#122033',
      secondary: '#5c6b7e',
    },
    divider: '#e3e8ef',
  },
  typography: {
    fontSize: 16,
    htmlFontSize: 16,
    fontFamily:
      '"Plus Jakarta Sans", ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    h1: { fontWeight: 800, letterSpacing: '-0.035em', lineHeight: 1.15, fontSize: '2.75rem' },
    h2: { fontWeight: 750, letterSpacing: '-0.03em', lineHeight: 1.2, fontSize: '2.25rem' },
    h3: { fontWeight: 700, letterSpacing: '-0.025em', lineHeight: 1.25, fontSize: '1.875rem' },
    h4: { fontWeight: 700, letterSpacing: '-0.02em', lineHeight: 1.3, fontSize: '1.5rem' },
    h5: { fontWeight: 650, letterSpacing: '-0.015em', lineHeight: 1.35, fontSize: '1.25rem' },
    h6: { fontWeight: 650, letterSpacing: '-0.01em', lineHeight: 1.4, fontSize: '1.125rem' },
    subtitle1: { fontWeight: 600, letterSpacing: '-0.01em', fontSize: '1.0625rem' },
    subtitle2: { fontWeight: 600, letterSpacing: '-0.005em', fontSize: '0.9375rem' },
    body1: { fontSize: '1.0625rem', lineHeight: 1.7, letterSpacing: '-0.005em' },
    body2: { fontSize: '0.9375rem', lineHeight: 1.6, letterSpacing: '-0.005em' },
    button: { fontWeight: 600, letterSpacing: '-0.01em', fontSize: '0.9375rem' },
    caption: { fontSize: '0.8125rem', lineHeight: 1.5 },
    overline: {
      fontWeight: 700,
      letterSpacing: '0.08em',
      fontSize: '0.75rem',
    },
  },
  components: {
    MuiCssBaseline: {
      styleOverrides: {
        body: {
          backgroundColor: '#f8f9fa',
          color: '#122033',
        },
        'html, body, #root': {
          height: '100%',
        },
      },
    },
    MuiAppBar: {
      styleOverrides: {
        root: {
          backgroundColor: '#ffffff',
          borderBottom: '1px solid #e3e8ef',
          color: '#122033',
          boxShadow: 'none',
        },
      },
    },
    MuiToolbar: {
      styleOverrides: {
        root: { minHeight: 60 },
      },
    },
    MuiCard: {
      defaultProps: { elevation: 0 },
      styleOverrides: {
        root: {
          borderRadius: 12,
          border: '1px solid #dee2e6',
          boxShadow: '0 2px 4px rgba(0, 0, 0, 0.05)',
          backgroundImage: 'none',
        },
      },
    },
    MuiButton: {
      defaultProps: { disableElevation: true },
      styleOverrides: {
        root: {
          textTransform: 'none',
          borderRadius: 8,
          paddingLeft: 16,
          paddingRight: 16,
          fontWeight: 600,
        },
        containedPrimary: {
          boxShadow: 'none',
          '&:hover': { boxShadow: '0 1px 2px rgba(15, 23, 42, 0.08)' },
        },
        outlined: {
          borderColor: '#d5dde6',
          '&:hover': {
            borderColor: '#0d6efd',
            backgroundColor: 'rgba(13, 110, 253, 0.06)',
          },
        },
        sizeSmall: { borderRadius: 7 },
      },
    },
    MuiContainer: {
      defaultProps: { maxWidth: false },
    },
    MuiPaper: {
      defaultProps: { elevation: 0 },
      styleOverrides: {
        root: { borderRadius: 12, backgroundImage: 'none' },
        outlined: { borderColor: '#e3e8ef' },
      },
    },
    MuiDrawer: {
      styleOverrides: {
        paper: {
          borderRight: '1px solid #dee2e6',
          backgroundColor: '#ffffff',
          color: '#212529',
          overflow: 'hidden',
        },
      },
    },
    MuiListItemButton: {
      styleOverrides: {
        root: {
          borderRadius: 8,
          marginInline: 8,
          '&.Mui-selected': {
            backgroundColor: '#0d6efd',
            color: '#ffffff',
            '&:hover': { backgroundColor: '#0a58ca' },
            '& .MuiListItemIcon-root': { color: '#ffffff' },
          },
        },
      },
    },
    MuiChip: {
      styleOverrides: {
        root: { fontWeight: 600, borderRadius: 6 },
      },
    },
    MuiOutlinedInput: {
      styleOverrides: {
        root: { borderRadius: 8, backgroundColor: '#ffffff' },
        notchedOutline: { borderColor: 'rgba(15, 23, 42, 0.12)' },
      },
    },
    MuiInputLabel: {
      styleOverrides: {
        root: { fontWeight: 550 },
      },
    },
    MuiTableCell: {
      styleOverrides: {
        head: {
          fontWeight: 700,
          color: '#122033',
          backgroundColor: '#f7f9fb',
          borderBottom: '1px solid #e3e8ef',
          whiteSpace: 'nowrap',
        },
      },
    },
    MuiStepper: {
      styleOverrides: { root: { paddingTop: 8, paddingBottom: 8 } },
    },
    MuiStepLabel: {
      styleOverrides: {
        label: {
          fontWeight: 600,
          '&.Mui-active': { fontWeight: 700 },
          '&.Mui-completed': { fontWeight: 600 },
        },
      },
    },
    MuiAlert: {
      styleOverrides: {
        root: { borderRadius: 10, border: '1px solid rgba(15, 23, 42, 0.06)' },
      },
    },
    MuiDialog: {
      defaultProps: { PaperProps: { elevation: 0 } },
      styleOverrides: {
        paper: {
          borderRadius: 12,
          border: '1px solid #e3e8ef',
          boxShadow: '0 24px 48px rgba(16, 24, 40, 0.16)',
          backgroundImage: 'none',
          maxHeight: 'min(880px, calc(100vh - 48px))',
          display: 'flex',
          flexDirection: 'column',
        },
      },
    },
    MuiTableContainer: {
      styleOverrides: { root: { overflow: 'auto', maxWidth: '100%' } },
    },
    MuiDialogTitle: {
      styleOverrides: {
        root: {
          fontWeight: 700,
          letterSpacing: '-0.02em',
          fontSize: '1.125rem',
          paddingTop: 20,
          paddingBottom: 12,
          borderBottom: '1px solid rgba(15, 23, 42, 0.06)',
        },
      },
    },
    MuiDialogContent: {
      styleOverrides: {
        root: { paddingTop: '20px !important', overflowY: 'auto' },
      },
    },
    MuiDialogActions: {
      styleOverrides: {
        root: {
          padding: '12px 20px 16px',
          borderTop: '1px solid rgba(15, 23, 42, 0.06)',
          gap: 8,
        },
      },
    },
    MuiMenu: {
      styleOverrides: {
        paper: {
          borderRadius: 10,
          border: '1px solid rgba(15, 23, 42, 0.08)',
          boxShadow: '0 12px 40px rgba(15, 23, 42, 0.12)',
        },
      },
    },
    MuiTabs: {
      styleOverrides: { indicator: { height: 2, borderRadius: 1 } },
    },
    MuiTab: {
      styleOverrides: {
        root: { textTransform: 'none', fontWeight: 600, minHeight: 44 },
      },
    },
    MuiTooltip: {
      styleOverrides: {
        tooltip: { borderRadius: 6, fontSize: '0.75rem', fontWeight: 500 },
      },
    },
  },
});

export default canTheme;
