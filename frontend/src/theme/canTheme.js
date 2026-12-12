import { createTheme } from '@mui/material/styles';

/**
 * Canonical Material UI theme for the Confidential AI Network console.
 * Enterprise security-console aesthetic: crisp neutral canvas, deep slate
 * navigation accents, royal cobalt primary, emerald verification states,
 * and tabular-numeral typography.
 */
export const canTheme = createTheme({
  shape: { borderRadius: 10 },
  palette: {
    mode: 'light',
    primary: {
      main: '#1D4ED8',
      dark: '#1E40AF',
      light: '#3B82F6',
      contrastText: '#FFFFFF',
    },
    secondary: {
      main: '#334155',
      dark: '#0F172A',
      light: '#64748B',
      contrastText: '#FFFFFF',
    },
    success: { main: '#0F766E', light: '#14B8A6', dark: '#115E59' },
    warning: { main: '#B45309', light: '#F59E0B', dark: '#92400E' },
    error: { main: '#BE123C', light: '#F43F5E', dark: '#9F1239' },
    info: { main: '#0284C7', light: '#38BDF8', dark: '#0369A1' },
    background: {
      default: '#F4F7FB',
      paper: '#FFFFFF',
    },
    text: {
      primary: '#0F172A',
      secondary: '#475569',
      disabled: '#94A3B8',
    },
    divider: '#E2E8F0',
  },
  typography: {
    fontSize: 14,
    htmlFontSize: 16,
    fontFamily:
      '"Plus Jakarta Sans", ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
    h1: { fontWeight: 800, letterSpacing: '-0.035em', lineHeight: 1.12, fontSize: '2.5rem' },
    h2: { fontWeight: 750, letterSpacing: '-0.03em', lineHeight: 1.18, fontSize: '2rem' },
    h3: { fontWeight: 700, letterSpacing: '-0.025em', lineHeight: 1.24, fontSize: '1.625rem' },
    h4: { fontWeight: 700, letterSpacing: '-0.02em', lineHeight: 1.28, fontSize: '1.375rem' },
    h5: { fontWeight: 650, letterSpacing: '-0.015em', lineHeight: 1.35, fontSize: '1.125rem' },
    h6: { fontWeight: 650, letterSpacing: '-0.01em', lineHeight: 1.4, fontSize: '1rem' },
    subtitle1: { fontWeight: 600, letterSpacing: '-0.01em', fontSize: '0.95rem' },
    subtitle2: { fontWeight: 600, letterSpacing: '-0.005em', fontSize: '0.875rem' },
    body1: { fontSize: '0.9375rem', lineHeight: 1.65, letterSpacing: '-0.005em' },
    body2: { fontSize: '0.85rem', lineHeight: 1.55, letterSpacing: '-0.003em' },
    button: { fontWeight: 600, letterSpacing: '-0.01em', fontSize: '0.875rem' },
    caption: { fontSize: '0.75rem', lineHeight: 1.45, color: '#64748B' },
    overline: {
      fontWeight: 700,
      letterSpacing: '0.09em',
      fontSize: '0.6875rem',
      lineHeight: 1.4,
    },
  },
  components: {
    MuiCssBaseline: {
      styleOverrides: {
        body: {
          backgroundColor: '#F4F7FB',
          color: '#0F172A',
          fontFeatureSettings: '"cv02", "cv03", "cv04", "cv11"',
        },
        'html, body, #root': {
          height: '100%',
        },
      },
    },
    MuiAppBar: {
      styleOverrides: {
        root: {
          backgroundColor: 'rgba(255, 255, 255, 0.88)',
          backdropFilter: 'blur(12px)',
          borderBottom: '1px solid #E2E8F0',
          color: '#0F172A',
          boxShadow: '0 1px 2px rgba(15, 23, 42, 0.03)',
        },
      },
    },
    MuiToolbar: {
      styleOverrides: {
        root: { minHeight: 62 },
      },
    },
    MuiCard: {
      defaultProps: { elevation: 0 },
      styleOverrides: {
        root: {
          borderRadius: 14,
          border: '1px solid #E2E8F0',
          boxShadow: '0 1px 2px rgba(15, 23, 42, 0.04), 0 4px 12px rgba(15, 23, 42, 0.02)',
          backgroundImage: 'none',
          transition: 'border-color 180ms ease, box-shadow 180ms ease, transform 180ms ease',
        },
      },
    },
    MuiButton: {
      defaultProps: { disableElevation: true },
      styleOverrides: {
        root: {
          textTransform: 'none',
          borderRadius: 9,
          paddingLeft: 16,
          paddingRight: 16,
          fontWeight: 600,
          transition: 'all 150ms cubic-bezier(0.2, 0, 0, 1)',
        },
        containedPrimary: {
          background: 'linear-gradient(180deg, #2563EB 0%, #1D4ED8 100%)',
          boxShadow: '0 1px 2px rgba(29, 78, 216, 0.28), inset 0 1px 0 rgba(255, 255, 255, 0.14)',
          '&:hover': {
            background: 'linear-gradient(180deg, #1D4ED8 0%, #1E40AF 100%)',
            boxShadow: '0 4px 12px rgba(29, 78, 216, 0.24)',
          },
        },
        outlined: {
          borderColor: '#CBD5E1',
          color: '#1E293B',
          backgroundColor: '#FFFFFF',
          '&:hover': {
            borderColor: '#94A3B8',
            backgroundColor: '#F8FAFC',
          },
        },
        sizeSmall: { borderRadius: 8, paddingTop: 5, paddingBottom: 5 },
        sizeLarge: { borderRadius: 10, paddingTop: 10, paddingBottom: 10, paddingLeft: 20, paddingRight: 20 },
      },
    },
    MuiContainer: {
      defaultProps: { maxWidth: false },
    },
    MuiPaper: {
      defaultProps: { elevation: 0 },
      styleOverrides: {
        root: { borderRadius: 14, backgroundImage: 'none' },
        outlined: {
          borderColor: '#E2E8F0',
          boxShadow: '0 1px 2px rgba(15, 23, 42, 0.03)',
        },
      },
    },
    MuiDrawer: {
      styleOverrides: {
        paper: {
          borderRight: '1px solid rgba(148, 163, 184, 0.14)',
          backgroundColor: '#0B1220',
          color: '#E2E8F0',
          overflow: 'hidden',
        },
      },
    },
    MuiListItemButton: {
      styleOverrides: {
        root: {
          borderRadius: 9,
          marginInline: 6,
          transition: 'background-color 140ms ease, color 140ms ease',
        },
      },
    },
    MuiChip: {
      styleOverrides: {
        root: {
          fontWeight: 600,
          borderRadius: 7,
          fontSize: '0.75rem',
        },
      },
    },
    MuiOutlinedInput: {
      styleOverrides: {
        root: {
          borderRadius: 9,
          backgroundColor: '#FFFFFF',
          transition: 'box-shadow 140ms ease, border-color 140ms ease',
          '&:hover .MuiOutlinedInput-notchedOutline': {
            borderColor: '#94A3B8',
          },
          '&.Mui-focused': {
            boxShadow: '0 0 0 3px rgba(37, 99, 235, 0.14)',
          },
        },
        notchedOutline: { borderColor: '#CBD5E1' },
      },
    },
    MuiInputLabel: {
      styleOverrides: {
        root: { fontWeight: 550, fontSize: '0.875rem' },
      },
    },
    MuiTableCell: {
      styleOverrides: {
        head: {
          fontWeight: 700,
          fontSize: '0.75rem',
          letterSpacing: '0.04em',
          textTransform: 'uppercase',
          color: '#475569',
          backgroundColor: '#F8FAFC',
          borderBottom: '1px solid #E2E8F0',
          whiteSpace: 'nowrap',
          paddingTop: 12,
          paddingBottom: 12,
        },
        body: {
          borderBottom: '1px solid #F1F5F9',
          color: '#1E293B',
          fontSize: '0.85rem',
        },
      },
    },
    MuiTableRow: {
      styleOverrides: {
        root: {
          transition: 'background-color 120ms ease',
          '&:hover': {
            backgroundColor: '#F8FAFC',
          },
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
          '&.Mui-active': { fontWeight: 700, color: '#0F172A' },
          '&.Mui-completed': { fontWeight: 600, color: '#0F766E' },
        },
      },
    },
    MuiAlert: {
      styleOverrides: {
        root: {
          borderRadius: 10,
          border: '1px solid rgba(15, 23, 42, 0.08)',
          fontSize: '0.85rem',
        },
      },
    },
    MuiDialog: {
      defaultProps: { PaperProps: { elevation: 0 } },
      styleOverrides: {
        paper: {
          borderRadius: 16,
          border: '1px solid #E2E8F0',
          boxShadow: '0 24px 60px rgba(15, 23, 42, 0.18)',
          backgroundImage: 'none',
          maxHeight: 'min(880px, calc(100vh - 48px))',
          display: 'flex',
          flexDirection: 'column',
        },
      },
    },
    MuiTableContainer: {
      styleOverrides: {
        root: {
          overflow: 'auto',
          maxWidth: '100%',
          borderRadius: 12,
        },
      },
    },
    MuiDialogTitle: {
      styleOverrides: {
        root: {
          fontWeight: 700,
          letterSpacing: '-0.02em',
          fontSize: '1.125rem',
          paddingTop: 20,
          paddingBottom: 14,
          borderBottom: '1px solid #F1F5F9',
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
          padding: '14px 20px 18px',
          borderTop: '1px solid #F1F5F9',
          gap: 8,
        },
      },
    },
    MuiMenu: {
      styleOverrides: {
        paper: {
          borderRadius: 12,
          border: '1px solid #E2E8F0',
          boxShadow: '0 14px 40px rgba(15, 23, 42, 0.14)',
        },
      },
    },
    MuiTabs: {
      styleOverrides: {
        indicator: { height: 2.5, borderRadius: 2 },
      },
    },
    MuiTab: {
      styleOverrides: {
        root: {
          textTransform: 'none',
          fontWeight: 600,
          minHeight: 44,
          fontSize: '0.875rem',
        },
      },
    },
    MuiTooltip: {
      styleOverrides: {
        tooltip: {
          backgroundColor: '#0F172A',
          borderRadius: 7,
          fontSize: '0.75rem',
          fontWeight: 500,
          padding: '6px 10px',
        },
      },
    },
  },
});

export default canTheme;
