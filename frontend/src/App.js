import React, { Suspense, lazy } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { ThemeProvider } from '@mui/material/styles';
import { Box, CircularProgress, CssBaseline } from '@mui/material';
import { QueryClient, QueryClientProvider } from 'react-query';
import { Toaster } from 'react-hot-toast';

import './utils/tokenManager';
import { UserProvider, useUser } from './contexts/UserContext';
import canTheme from './theme/canTheme';

// Core shell kept eager for instant first paint
import Layout from './components/Layout';
import RoleProtectedRoute from './components/RoleProtectedRoute';

// Route-level code splitting via React.lazy
const DashboardSelector = lazy(() => import('./components/dashboards/DashboardSelector'));
const Datasets = lazy(() => import('./pages/Datasets'));
const DatasetDetail = lazy(() => import('./pages/DatasetDetail'));
const AddDataset = lazy(() => import('./pages/AddDataset'));
const Contracts = lazy(() => import('./pages/Contracts'));
const ContractDetail = lazy(() => import('./pages/ContractDetail'));
const CreateRicardianContract = lazy(() => import('./pages/CreateRicardianContract'));
const Users = lazy(() => import('./pages/Users'));
const TSP = lazy(() => import('./pages/TSP'));
const Notifications = lazy(() => import('./pages/Notifications'));
const UserRegistration = lazy(() => import('./pages/UserRegistration'));
const Login = lazy(() => import('./pages/Login'));
const ForgotPassword = lazy(() => import('./pages/ForgotPassword'));
const ResetPassword = lazy(() => import('./pages/ResetPassword'));
const LandingPage = lazy(() => import('./pages/LandingPage'));
const OciScaffoldDemo = lazy(() => import('./pages/OciScaffoldDemo'));
const FirstLoginWizard = lazy(() => import('./pages/FirstLoginWizard.simple'));
const EnterpriseDIDManagement = lazy(() => import('./pages/EnterpriseDIDManagement'));
const Profile = lazy(() => import('./pages/Profile'));
const TestContracts = lazy(() => import('./pages/TestContracts'));
const DirectTest = lazy(() => import('./pages/DirectTest'));
const TSPAzureCredentials = lazy(() => import('./pages/TSPAzureCredentials'));
const TSPCloudCredentials = lazy(() => import('./pages/TSPCloudCredentials'));
const InfrastructureProvisioning = lazy(() => import('./pages/InfrastructureProvisioning'));
const TrainingEnvironment = lazy(() => import('./pages/TrainingEnvironment'));
const TDCModelUpload = lazy(() => import('./pages/TDCModelUpload'));
const TDCTraining = lazy(() => import('../../training/ui/TDCTraining'));
const TDCInference = lazy(() => import('../../inference/ui/TDCInference'));
const EnvironmentMarketplace = lazy(() => import('./pages/EnvironmentMarketplace'));
const ScittCcfDashboard = lazy(() => import('./components/ScittCcfDashboard'));
const CANJobs = lazy(() => import('./pages/CANJobs'));
const AuditorAuditTree = lazy(() => import('./pages/AuditorAuditTree'));
const AuditorDashboard = lazy(() => import('./pages/dashboards/AuditorDashboard'));

const RouteLoader = () => (
  <Box
    sx={{
      display: 'flex',
      justifyContent: 'center',
      alignItems: 'center',
      minHeight: '50vh',
    }}
  >
    <CircularProgress size={32} />
  </Box>
);

const ProtectedRoute = ({ children }) => {
  const { currentUser: user, isInitializing } = useUser();
  const token = localStorage.getItem('authToken');

  if (isInitializing) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh' }}>
        <div>Loading...</div>
      </div>
    );
  }

  if (!token) {
    return <Navigate to="/login" replace />;
  }

  if (token && !user) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh' }}>
        <div>Authenticating...</div>
      </div>
    );
  }

  return children;
};

const PublicRoute = ({ children }) => {
  const { currentUser: user, isInitializing } = useUser();
  const currentPath = window.location.pathname;
  const isNavigatingToRegistration = sessionStorage.getItem('navigatingToRegistration');

  if (isInitializing) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh' }}>
        <div>Loading...</div>
      </div>
    );
  }

  if (isNavigatingToRegistration && currentPath === '/register') {
    return children;
  }

  if (user) {
    if (user.firstLogin) {
      return children;
    }
    return <Navigate to="/dashboard" replace />;
  }

  return children;
};

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

function LegacyCcrpToTspRedirect() {
  const { pathname, search, hash } = useLocation();
  const rest = pathname.replace(/^\/ccrp/, '') || '';
  return <Navigate to={`/tsp${rest}${search}${hash}`} replace />;
}

function AppRoutes() {
  return (
    <Suspense fallback={<RouteLoader />}>
      <Routes>
        {/* Public Routes */}
        <Route path="/" element={<LandingPage />} />
        <Route path="/demo/oci-scaffolds" element={<OciScaffoldDemo />} />
        <Route path="/login" element={<PublicRoute><Login /></PublicRoute>} />
        <Route path="/register" element={<PublicRoute><UserRegistration /></PublicRoute>} />
        <Route path="/forgot-password" element={<PublicRoute><ForgotPassword /></PublicRoute>} />
        <Route path="/reset-password" element={<PublicRoute><ResetPassword /></PublicRoute>} />
        <Route path="/first-login" element={<FirstLoginWizard />} />

        {/* Protected Routes */}
        <Route
          path="/app"
          element={
            <ProtectedRoute>
              <Layout>
                <Navigate to="/dashboard" replace />
              </Layout>
            </ProtectedRoute>
          }
        />

        <Route
          path="/dashboard"
          element={
            <ProtectedRoute>
              <Layout>
                <DashboardSelector />
              </Layout>
            </ProtectedRoute>
          }
        />

        {/* Admin Routes */}
        <Route
          path="/admin/*"
          element={
            <RoleProtectedRoute allowedRoles={['AppAdmin']}>
              <Layout>
                <Routes>
                  <Route path="/" element={<Navigate to="/admin/dashboard" replace />} />
                  <Route path="/dashboard" element={<DashboardSelector />} />
                  <Route path="/users" element={<Users />} />
                  <Route path="/contracts" element={<Contracts />} />
                  <Route path="/datasets" element={<Datasets />} />
                  <Route path="/datasets/:datasetId" element={<DatasetDetail />} />
                  <Route path="/analytics" element={<div>Admin Analytics</div>} />
                  <Route path="/compliance" element={<div>DPDP Compliance</div>} />
                  <Route path="/system" element={<div>System Settings</div>} />
                  <Route path="/scitt-ccf" element={<ScittCcfDashboard />} />
                  <Route path="/breaches/:breachId" element={<div>Data Breach Details</div>} />
                </Routes>
              </Layout>
            </RoleProtectedRoute>
          }
        />

        {/* TDP Routes */}
        <Route
          path="/tdp/*"
          element={
            <RoleProtectedRoute allowedRoles={['TDP']}>
              <Layout>
                <Routes>
                  <Route path="/" element={<Navigate to="/tdp/dashboard" replace />} />
                  <Route path="/dashboard" element={<DashboardSelector />} />
                  <Route path="/datasets" element={<Datasets />} />
                  <Route path="/datasets/add" element={<AddDataset />} />
                  <Route path="/datasets/:datasetId" element={<div>TDP Dataset Details</div>} />
                  <Route path="/contracts" element={<Contracts />} />
                  <Route path="/contracts/:contractId" element={<ContractDetail />} />
                  <Route path="/payments" element={<div>TDP Payments</div>} />
                  <Route path="/analytics" element={<div>TDP Analytics</div>} />
                </Routes>
              </Layout>
            </RoleProtectedRoute>
          }
        />

        {/* TDC Routes */}
        <Route
          path="/tdc/*"
          element={
            <RoleProtectedRoute allowedRoles={['TDC']}>
              <Layout>
                <Routes>
                  <Route path="/" element={<Navigate to="/tdc/dashboard" replace />} />
                  <Route path="/dashboard" element={<DashboardSelector />} />
                  <Route path="/datasets" element={<Datasets />} />
                  <Route path="/datasets/:datasetId" element={<div>TDC Dataset Details</div>} />
                  <Route path="/models/upload" element={<TDCModelUpload />} />
                  <Route path="/marketplace" element={<EnvironmentMarketplace />} />
                  <Route path="/contracts" element={<Contracts />} />
                  <Route path="/contracts/:contractId" element={<ContractDetail />} />
                  <Route path="/training" element={<TDCTraining />} />
                  <Route path="/inference" element={<TDCInference />} />
                  <Route path="/payments" element={<div>TDC Payments</div>} />
                </Routes>
              </Layout>
            </RoleProtectedRoute>
          }
        />

        {/* Legacy CCRP URLs -> TSP */}
        <Route path="/ccrp/*" element={<LegacyCcrpToTspRedirect />} />

        {/* TSP Routes */}
        <Route
          path="/tsp/*"
          element={
            <RoleProtectedRoute allowedRoles={['TSP', 'AppAdmin']}>
              <Layout>
                <Routes>
                  <Route path="/" element={<Navigate to="/tsp/dashboard" replace />} />
                  <Route path="/dashboard" element={<DashboardSelector />} />
                  <Route path="/environments" element={<div>TSP Environments</div>} />
                  <Route path="/environments/:envId" element={<div>TSP Environment Details</div>} />
                  <Route path="/azure-credentials" element={<TSPAzureCredentials />} />
                  <Route path="/cloud-credentials" element={<TSPCloudCredentials />} />
                  <Route path="/infrastructure" element={<InfrastructureProvisioning />} />
                  <Route path="/training-environment" element={<TrainingEnvironment />} />
                  <Route path="/contracts" element={<Contracts />} />
                  <Route path="/contracts/:contractId" element={<ContractDetail />} />
                  <Route path="/attestation" element={<div>TSP Attestation</div>} />
                  <Route path="/resources" element={<div>TSP Resources</div>} />
                  <Route path="/analytics" element={<div>TSP Analytics</div>} />
                  <Route path="/security" element={<div>TSP Security</div>} />
                </Routes>
              </Layout>
            </RoleProtectedRoute>
          }
        />

        {/* Auditor Routes */}
        <Route
          path="/auditor/*"
          element={
            <RoleProtectedRoute allowedRoles={['Auditor', 'AppAdmin']}>
              <Layout>
                <Routes>
                  <Route path="/" element={<Navigate to="/auditor/dashboard" replace />} />
                  <Route path="/dashboard" element={<AuditorDashboard />} />
                  <Route path="/contracts" element={<Contracts />} />
                  <Route path="/contracts/:contractId" element={<ContractDetail />} />
                  <Route path="/contracts/:contractId/audit-tree" element={<AuditorAuditTree />} />
                </Routes>
              </Layout>
            </RoleProtectedRoute>
          }
        />

        {/* Shared Authenticated Routes */}
        <Route path="/datasets" element={<ProtectedRoute><Layout><Datasets /></Layout></ProtectedRoute>} />
        <Route path="/datasets/:datasetId" element={<ProtectedRoute><Layout><DatasetDetail /></Layout></ProtectedRoute>} />
        <Route path="/datasets/add" element={<ProtectedRoute><Layout><AddDataset /></Layout></ProtectedRoute>} />
        <Route path="/contracts" element={<ProtectedRoute><Layout><Contracts /></Layout></ProtectedRoute>} />
        <Route path="/contracts/:contractId" element={<ProtectedRoute><Layout><ContractDetail /></Layout></ProtectedRoute>} />
        <Route
          path="/contracts/create"
          element={<RoleProtectedRoute allowedRoles={['TDC']}><Layout><CreateRicardianContract /></Layout></RoleProtectedRoute>}
        />
        <Route
          path="/contracts/create-ricardian"
          element={<RoleProtectedRoute allowedRoles={['TDC']}><Layout><CreateRicardianContract /></Layout></RoleProtectedRoute>}
        />
        <Route
          path="/tsp"
          element={<RoleProtectedRoute allowedRoles={['TSP', 'AppAdmin']}><Layout><TSP /></Layout></RoleProtectedRoute>}
        />
        <Route path="/notifications" element={<ProtectedRoute><Layout><Notifications /></Layout></ProtectedRoute>} />
        <Route path="/enterprise-did" element={<ProtectedRoute><Layout><EnterpriseDIDManagement /></Layout></ProtectedRoute>} />
        <Route path="/profile" element={<ProtectedRoute><Layout><Profile /></Layout></ProtectedRoute>} />
        <Route path="/profile/:userId" element={<ProtectedRoute><Layout><Profile /></Layout></ProtectedRoute>} />
        <Route path="/can/jobs" element={<ProtectedRoute><Layout><CANJobs /></Layout></ProtectedRoute>} />

        {/* Test Routes */}
        <Route path="/test-contracts" element={<TestContracts />} />
        <Route path="/direct-test" element={<DirectTest />} />

        {/* Legacy & Catch-All */}
        <Route path="/user-registration" element={<Navigate to="/register" replace />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider theme={canTheme}>
        <CssBaseline />
        <UserProvider>
          <Box className="can-app-frame can-scroll">
            <Router future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
              <AppRoutes />
            </Router>
          </Box>
          <Toaster position="top-right" />
        </UserProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

export default App;
