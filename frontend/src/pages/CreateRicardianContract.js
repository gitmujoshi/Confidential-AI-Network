import React, { useState, useEffect, useMemo } from 'react';
import {
  Box,
  Grid,
  Card,
  CardContent,
  Typography,
  Button,
  TextField,
  FormControl,
  InputLabel,
  Select,
  MenuItem,
  Stepper,
  Step,
  StepLabel,
  Alert,
  AlertTitle,
  Divider,
  CircularProgress,
  Chip,
  Accordion,
  AccordionSummary,
  AccordionDetails,
  List,
  ListItem,
  ListItemText,
  ListItemIcon,
  Checkbox,
  FormControlLabel,
  FormHelperText,
} from '@mui/material';
import {
  ExpandMore as ExpandMoreIcon,
  Security as SecurityIcon,
  Code as CodeIcon,
  Description as DescriptionIcon,
  Verified as VerifiedIcon,
  Cloud as CloudIcon,
} from '@mui/icons-material';
import { useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from 'react-query';
import { apiService } from '../services/api';
import toast from 'react-hot-toast';
import { useUser } from '../contexts/UserContext';
import MultiDatasetSelector from '../components/MultiDatasetSelector';
import HuggingfaceHubBadge from '../components/HuggingfaceHubBadge';
import { extractHfFromDataset, extractHfFromModel } from '../utils/huggingface';
import MultiTSPSelector from '../components/MultiTSPSelector';
import ContractTemplateSelector from '../components/ContractTemplateSelector';
import ContractValidationService from '../services/contractValidationService';

/**
 * CreateRicardianContract Component
 * 
 * This component allows TDC (Training Data Consumer) users to create contracts.
 * Contracts combine human-readable legal documents with machine-executable smart contracts.
 * 
 * Features:
 * - Legal document generation based on contract type
 * - Cryptographic hash creation for legal document
 * - Ricardian signature binding legal to smart contract
 * - Smart contract deployment
 * - Multi-KMS support for data encryption
 * - Azure Confidential Computing integration
 * 
 * Role-Based Access Control:
 * - ONLY TDC users can access this component
 * - TDP and TSP users will see access denied message
 * 
 * Workflow:
 * 1. TDC selects contract type and dataset
 * 2. TDC configures contract parameters and environment specs
 * 3. TDC reviews legal document and smart contract details
 * 4. TDC creates contract (TDP auto-signs)
 * 
 * Security:
 * - Wallet-based authentication required
 * - All blockchain interactions use MetaMask signing
 * - Private keys never transmitted to backend
 * - Cryptographic binding ensures integrity
 */

// Stepper steps for contract creation process
const steps = [
  'Select Contract Template',
  'Contract Details & Dataset Selection',
  'Configure Environment & TSP',
  'Review Legal Document & Smart Contract',
  'Create Contract'
];

function CreateRicardianContract() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { currentUser, isTDC, isAuthenticated } = useUser();
  
  // Initialize validation service
  const validationService = new ContractValidationService();
  
  // Component state
  const [activeStep, setActiveStep] = useState(0);
  const [selectedTemplate, setSelectedTemplate] = useState(null);
  const [selectedDatasets, setSelectedDatasets] = useState([]); // Array of selected datasets
  const [datasetPrices, setDatasetPrices] = useState({}); // Individual pricing per dataset
  const [selectedTsp, setSelectedTsp] = useState('');
  const [selectedTspCloudProviders, setSelectedTspCloudProviders] = useState({}); // { [tspId]: provider }
  const [selectedAiModels, setSelectedAiModels] = useState(''); // Single selected AI model ID
  const [selectedCloudProvider, setSelectedCloudProvider] = useState(''); // Add cloud provider filter
  const [contractData, setContractData] = useState({
    price: '',
    duration: '',
    termsAndConditions: '',
  });
  const [environmentSpecs, setEnvironmentSpecs] = useState({
    type: 'cloud',
    instanceType: '',
    cpu: '',
    memory: '',
    storage: '',
    gpu: '',
    notes: '',
    compute: {
      gpuCount: 0,
      gpuType: null,
      confidentialGpu: false,
    },
    infrastructure: {
      computeType: 'confidential-vm',
      memoryGB: 32,
      cpuCores: 8,
      gpuType: null,
      gpuCount: 0,
      confidentialGpu: false,
    },
    security: {
      attestationRequired: true,
      encryptionAtRest: true,
      encryptionInTransit: true,
      networkIsolation: true
    },
    kms: {
      provider: '',
      keyId: '',
      algorithm: '',
      rotationPeriod: '',
      keyName: 'training-data-key',
      region: 'eastus'
    }
  });


  // State for TSP users
  const [availableTspUsers, setAvailableTspUsers] = useState([]);

  // Load TSP users when user is authenticated
  useEffect(() => {
    const loadTspUsers = async () => {
      if (!isAuthenticated) {
        console.log('⏳ User not authenticated yet, skipping TSP loading...');
        return;
      }

      try {
        console.log('🔍 Loading TSP users...');
        // Try /api/users/tsp first (available to all authenticated users)
        let tspResponse;
        try {
          tspResponse = await apiService.get('/api/users/tsp');
          console.log('📊 TSP Response from /api/users/tsp:', tspResponse);
          if (tspResponse.data && Array.isArray(tspResponse.data)) {
            console.log('✅ TSP Users loaded:', tspResponse.data.length, 'users');
            setAvailableTspUsers(tspResponse.data);
          } else {
            console.warn('⚠️ TSP Response data is not an array:', tspResponse.data);
            setAvailableTspUsers([]);
          }
        } catch (tspError) {
          console.warn('⚠️ /api/users/tsp failed, trying /api/tsp/all:', tspError.response?.data);
          // Fallback to /api/tsp/all
          try {
            tspResponse = await apiService.get('/api/tsp/all');
            console.log('📊 TSP Response from /api/tsp/all:', tspResponse);
            if (tspResponse.data && tspResponse.data.tspUsers && Array.isArray(tspResponse.data.tspUsers)) {
              console.log('✅ TSP Users loaded from /api/tsp/all:', tspResponse.data.tspUsers.length, 'users');
              setAvailableTspUsers(tspResponse.data.tspUsers);
            } else {
              console.warn('⚠️ TSP /all Response data.tspUsers is not an array:', tspResponse.data);
              setAvailableTspUsers([]);
            }
          } catch (allError) {
            console.error('❌ Both TSP endpoints failed:', allError);
            console.error('Error details:', allError.response?.data);
            setAvailableTspUsers([]);
          }
        }
      } catch (generalError) {
        console.error('❌ Failed to load TSP users:', generalError);
        setAvailableTspUsers([]);
      }
    };

    loadTspUsers();
  }, [isAuthenticated]);

  // Handler functions for environment specs
  const handleEnvironmentSpecChange = (field, value) => {
    setEnvironmentSpecs(prev => ({
      ...prev,
      [field]: value
    }));
  };

  const handleGpuSelection = (gpuType) => {
    setEnvironmentSpecs((prev) => {
      const previousCount = prev.compute?.gpuCount || 0;
      const gpuCount = gpuType ? Math.max(previousCount, 1) : 0;
      const confidentialGpu = gpuType ? Boolean(prev.compute?.confidentialGpu) : false;
      return {
        ...prev,
        gpu: gpuType,
        compute: { gpuCount, gpuType: gpuType || null, confidentialGpu },
        infrastructure: {
          ...(prev.infrastructure || {}),
          gpuCount,
          gpuType: gpuType || null,
          confidentialGpu,
        },
      };
    });
  };

  const handleGpuCountChange = (gpuCount) => {
    const count = Number.isFinite(gpuCount) && gpuCount > 0 ? gpuCount : 1;
    setEnvironmentSpecs((prev) => ({
      ...prev,
      compute: { ...(prev.compute || {}), gpuCount: count },
      infrastructure: { ...(prev.infrastructure || {}), gpuCount: count },
    }));
  };

  const handleConfidentialGpuChange = (confidentialGpu) => {
    setEnvironmentSpecs((prev) => ({
      ...prev,
      compute: { ...(prev.compute || {}), confidentialGpu },
      infrastructure: { ...(prev.infrastructure || {}), confidentialGpu },
    }));
  };

  const handleKmsConfigChange = (field, value) => {
    setEnvironmentSpecs(prev => ({
      ...prev,
      kms: {
        ...prev.kms,
        [field]: value
      }
    }));
  };

  const handleCloudAccountChange = (provider, field, value) => {
    setEnvironmentSpecs((prev) => ({
      ...prev,
      cloudAccounts: {
        ...(prev.cloudAccounts || {}),
        [provider]: {
          ...((prev.cloudAccounts && prev.cloudAccounts[provider]) || {}),
          [field]: value,
        },
      },
    }));
  };

  // When TSP cloud provider is OCI, hydrate Vault KMS + confidential compute into environmentSpecs
  // so contract / training / provenance share the same refs as the OCI mock product flow.
  useEffect(() => {
    if (!selectedTsp) return;
    const selectedTspUser = availableTspUsers.find(
      (u) =>
        String(u.id) === String(selectedTsp) ||
        (u.depaId != null && String(u.depaId) === String(selectedTsp))
    );
    const tspSelectionKey = selectedTspUser?.depaId || selectedTspUser?.id || selectedTsp;
    const provider =
      selectedTspCloudProviders[tspSelectionKey] ||
      selectedTspCloudProviders[selectedTspUser?.id] ||
      selectedTspUser?.cloudProviders?.[0] ||
      selectedCloudProvider ||
      '';
    if (String(provider).toUpperCase() !== 'OCI') return;
    let cancelled = false;
    (async () => {
      const { applyOciTspEnvironmentDefaults } = await import('../data/ociScaffoldMock');
      if (cancelled) return;
      setEnvironmentSpecs((prev) => applyOciTspEnvironmentDefaults(prev));
    })();
    return () => {
      cancelled = true;
    };
  }, [selectedTsp, selectedTspCloudProviders, selectedCloudProvider, availableTspUsers]);

  // Add comprehensive training environment specifications
  const [trainingEnvironment, _setTrainingEnvironment] = useState({
    tspPlatform: {
      provider: '',
      platform: 'PRIVATE_CLOUD',
      infrastructure: {
        compute: {
          type: 'DEDICATED_SERVERS',
          specifications: {
            cpu: '64 cores (AMD EPYC 7763)',
            memory: '512 GB DDR4 ECC',
            gpu: '8x NVIDIA A100 (80GB each)',
            storage: '10 TB NVMe SSD',
            network: '100 Gbps dedicated'
          },
          isolation: 'PHYSICAL_SEPARATION',
          location: 'ON_PREMISE_SECURE_FACILITY'
        },
        storage: {
          type: 'ENCRYPTED_STORAGE',
          encryption: 'AES-256-XTS',
          keyManagement: 'HSM_PROTECTED',
          backup: 'AIR_GAPPED_BACKUP',
          redundancy: '3X_REPLICATION'
        },
        network: {
          type: 'PRIVATE_NETWORK',
          isolation: 'VPN_ONLY_ACCESS',
          firewall: 'NEXT_GEN_FIREWALL',
          monitoring: '24X7_SURVEILLANCE',
          bandwidth: '100 Gbps dedicated'
        }
      },
      security: {
        authentication: {
          method: 'MULTI_FACTOR_AUTH',
          factors: ['SMART_CARD', 'BIOMETRIC', 'PIN'],
          sessionTimeout: '4 hours',
          maxAttempts: 3
        },
        authorization: {
          model: 'ROLE_BASED_ACCESS',
          roles: ['DATA_SCIENTIST', 'SYSTEM_ADMIN', 'AUDITOR'],
          principle: 'LEAST_PRIVILEGE'
        },
        monitoring: {
          logging: 'COMPREHENSIVE_AUDIT_LOG',
          alerting: 'REAL_TIME_ALERTS',
          analytics: 'BEHAVIOR_ANALYTICS',
          retention: '7 years'
        },
        compliance: {
          standards: ['ISO_27001', 'SOC_2', 'HIPAA', 'GDPR', 'DPDP_2023'],
          certifications: ['FEDRAMP', 'HITRUST'],
          audits: 'QUARTERLY_SECURITY_AUDITS'
        }
      }
    },
    trainingSpecifications: {
      modelType: 'DIAGNOSTIC_AI_MODEL',
      architecture: {
        type: 'DEEP_LEARNING',
        framework: 'TensorFlow 2.12',
        model: 'Transformer-based classifier',
        parameters: '500M parameters',
        inputSize: '512x512x3 (medical images)',
        outputClasses: 15
      },
      training: {
        algorithm: 'Federated Learning',
        privacyTechniques: [
          'DIFFERENTIAL_PRIVACY',
          'SECURE_MULTIPARTY_COMPUTATION',
          'HOMOMORPHIC_ENCRYPTION'
        ],
        hyperparameters: {
          learningRate: 0.001,
          batchSize: 32,
          epochs: 100,
          optimizer: 'Adam',
          lossFunction: 'Categorical Crossentropy'
        },
        validation: {
          method: '5_FOLD_CROSS_VALIDATION',
          metrics: ['Precision', 'Recall', 'F1-Score', 'AUC-ROC'],
          targetAccuracy: 0.95
        }
      },
      dataProcessing: {
        preprocessing: [
          'IMAGE_NORMALIZATION',
          'DATA_AUGMENTATION',
          'FEATURE_EXTRACTION'
        ],
        privacy: [
          'DATA_ANONYMIZATION',
          'K_ANONYMITY',
          'DIFFERENTIAL_PRIVACY'
        ],
        quality: [
          'DATA_VALIDATION',
          'OUTLIER_DETECTION',
          'MISSING_DATA_HANDLING'
        ]
      }
    },
    deployment: {
      environment: 'ISOLATED_CONTAINER',
      orchestration: 'Kubernetes',
      scaling: 'AUTO_SCALING',
      monitoring: 'PROMETHEUS_GRAFANA',
      backup: 'AUTOMATED_BACKUP'
    }
  });

  // Add compliance specifications
  const [_complianceSpecs, _setComplianceSpecs] = useState({
    regulations: [
      {
        name: 'DPDP_2023',
        status: 'COMPLIANT',
        requirements: [
          'Data minimization implemented',
          'Purpose limitation enforced',
          'Retention period set to 90 days',
          'Consent management in place',
          'Data subject rights implemented'
        ]
      },
      {
        name: 'HIPAA',
        status: 'COMPLIANT',
        requirements: [
          'PHI de-identification implemented',
          'Access controls enforced',
          'Audit logging maintained',
          'Breach notification procedures',
          'Business associate agreements'
        ]
      },
      {
        name: 'GDPR',
        status: 'COMPLIANT',
        requirements: [
          'Right to erasure implemented',
          'Data portability supported',
          'Privacy by design applied',
          'DPO contact information',
          'Cross-border transfer safeguards'
        ]
      },
      {
        name: 'ISO_27001',
        status: 'COMPLIANT',
        requirements: [
          'Information security management',
          'Risk assessment completed',
          'Security controls implemented',
          'Regular security audits',
          'Incident response procedures'
        ]
      }
    ]
  });

  // Add training parameters state
  const [trainingParams, setTrainingParams] = useState({
    maxPrivacyLoss: 0.1,
    minAccuracy: 0.85,
    maxTrainingRuns: 5, // Maximum number of training runs permitted
    differentialPrivacy: {
      enabled: true,
      epsilon: 0.1,
      delta: 1e-5
    },
    federatedLearning: {
      enabled: true,
      communicationRounds: 100
    },
    secureMultiPartyComputation: {
      enabled: false
    }
  });
  const [legalDocument, setLegalDocument] = useState(null);
  const [smartContractData, setSmartContractData] = useState(null);
  const [isGeneratingPreview, setIsGeneratingPreview] = useState(false);
  const [contractCreationError, setContractCreationError] = useState(null);
  const [createdContract, setCreatedContract] = useState(null);

  // Fetch data
  const { data: datasetsResponse, isLoading: datasetsLoading } = useQuery(
    'datasets',
    () => apiService.getDatasets({ limit: 250, offset: 0 }, currentUser)
  );
  const { data: aiModelsResponse, isLoading: _aiModelsLoading } = useQuery('ai-models', apiService.getAIModels);
  
  // Manual TSP users fetch to avoid React Query parameter injection
  const [tspUsersResponse, setTspUsersResponse] = React.useState(null);
  
  React.useEffect(() => {
    const fetchTspUsers = async () => {
      try {
        const response = await apiService.getTSPUsers();
        setTspUsersResponse(response);
      } catch (error) {
        console.error('❌ TSP users fetch error:', error);
        setTspUsersResponse(null);
      }
    };
    
    fetchTspUsers();
  }, []);
  
  const tspUsers = tspUsersResponse?.tspUsers || [];
  
  // Get datasets and extract unique TDP users from dataset owners
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const datasets = datasetsResponse?.datasets || [];
  const _tdpUsers = datasets
    .map(dataset => dataset.owner)
    .filter((owner, index, self) => 
      owner && self.findIndex(o => o.id === owner.id) === index
    );

  const selectedModel = useMemo(() => {
    const id = selectedAiModels ? parseInt(String(selectedAiModels), 10) : NaN;
    if (!Number.isFinite(id)) return null;
    return (aiModelsResponse?.models || []).find((m) => m.id === id) || null;
  }, [selectedAiModels, aiModelsResponse]);

  const selectedModelHfRef = useMemo(() => extractHfFromModel(selectedModel), [selectedModel]);

  const selectedDatasetHfRefs = useMemo(
    () =>
      selectedDatasets
        .map((d) => ({ dataset: d, hfRef: extractHfFromDataset(d) }))
        .filter((entry) => entry.hfRef),
    [selectedDatasets]
  );

  function inferTaskFromModel(model) {
    if (!model) return null;
    const framework = String(model.framework || model.type || '').toLowerCase();
    const arch = String(model.architecture || '').toLowerCase();

    if (arch.includes('bert') || arch.includes('transformer') || arch.includes('gpt')) return 'text';
    if (arch.includes('resnet') || arch.includes('cnn') || arch.includes('conv') || arch.includes('vit')) return 'vision';
    if (
      framework.includes('sklearn') ||
      framework.includes('xgboost') ||
      framework.includes('lightgbm') ||
      framework === 'other' ||
      arch.includes('logistic') ||
      arch.includes('regression')
    ) {
      return 'tabular';
    }
    return null;
  }

  function inferDatasetKind(dataset) {
    if (!dataset) return null;
    if (dataset.modality) return String(dataset.modality).toLowerCase();
    const category = String(dataset.category || '').toLowerCase();
    const tags = Array.isArray(dataset.tags) ? dataset.tags.map((t) => String(t).toLowerCase()) : [];
    const hay = `${category} ${tags.join(' ')}`.trim();

    if (hay.includes('image') || hay.includes('vision') || hay.includes('cifar') || hay.includes('mnist')) return 'vision';
    if (hay.includes('text') || hay.includes('nlp') || hay.includes('news') || hay.includes('imdb')) return 'text';
    if (hay.includes('tabular') || hay.includes('table') || hay.includes('csv') || hay.includes('structured')) return 'tabular';
    return null;
  }

  const modelTaskType = useMemo(() => inferTaskFromModel(selectedModel), [selectedModel]);

  const compatibleDatasets = useMemo(() => {
    if (!modelTaskType) return datasets;
    const filtered = datasets.filter((d) => inferDatasetKind(d) === modelTaskType);
    // If we can't classify anything (or dataset metadata is missing), don't hard-block dataset selection.
    return filtered.length > 0 ? filtered : datasets;
  }, [datasets, modelTaskType]);

  // If the model changes, drop any datasets that are no longer compatible.
  useEffect(() => {
    if (!modelTaskType) return;
    const keep = selectedDatasets.filter((d) => inferDatasetKind(d) === modelTaskType);
    if (keep.length === selectedDatasets.length) return;
    setSelectedDatasets(keep);
    toast.error('Some selected datasets were removed because they are not compatible with the selected AI model type.');
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelTaskType]);

  // SCITT CCF is optional in local/dev: if it isn't configured, we still allow contract creation
  // (the backend may disable SCITT when required env vars are missing).
  const { data: scittHealth } = useQuery('scitt-ccf-health', apiService.getScittCcfHealth, {
    retry: false,
    staleTime: 30_000,
  });
  const scittAvailable =
    Boolean(scittHealth) &&
    (scittHealth.scittCcf?.isHealthy === true || scittHealth.scittCcf?.isEnabled === true);

  // Contract creation mutation - Create contract first, then SCITT CCF claim (when available)
  const createRicardianContractMutation = useMutation(
    async (data) => {
      // First create the contract in the regular contracts table
      const contractResponse = await apiService.createRicardianContract(data);
      
      if (contractResponse?.contract?.contractId) {
        // Then create the SCITT CCF claim using the actual contract ID (optional)
        if (scittAvailable) {
          const scittData = {
            ...data,
            contractId: contractResponse.contract.contractId // Use the actual contract ID from the database
          };
          const scittResponse = await apiService.createScittCcfContract(scittData);
          return {
            ...contractResponse,
            scittCcf: scittResponse
          };
        }
      }
      
      return contractResponse;
    },
    {
      onSuccess: (response) => {
        setContractCreationError(null);
        
        if (response?.contract?.contractId) {
          // Contract created successfully
          setCreatedContract({
            contract: {
              contractId: response.contract.contractId,
              claimId: response.scittCcf?.claimId,
              source: response.scittCcf ? 'SCITT_CCF' : 'DATABASE'
            },
            message: response.scittCcf
              ? (response.scittCcf?.message || 'Contract created successfully with SCITT CCF integration!')
              : 'Contract created successfully!'
          });
          queryClient.invalidateQueries('contracts');
          toast.success(
            response.scittCcf
              ? 'Contract created successfully with SCITT CCF integration!'
              : 'Contract created successfully!'
          );
          
          // Navigate to the newly created contract detail page
          navigate(`/contracts/${response.contract.contractId}`);
        } else {
          // Fallback to old format for backward compatibility
          setCreatedContract(response);
          queryClient.invalidateQueries('contracts');
          toast.success('Contract created successfully!');
          
          if (response?.contract?.contractId) {
            navigate(`/contracts/${response.contract.contractId}`);
          } else {
            setActiveStep(activeStep + 1);
          }
        }
      },
      onError: (error) => {
        console.error('Contract creation error:', error);
        let errorMsg = 'Failed to create contract';
        if (error?.response?.data?.error) {
          errorMsg = error.response.data.error;
          if (error.response.data.details) {
            errorMsg += '\n' + error.response.data.details;
          }
        } else if (error?.message) {
          errorMsg = error.message;
        }
        setContractCreationError(errorMsg);
        toast.error('Failed to create contract');
      },
    }
  );

  // Role-based access control - only TDC can create contracts
  if (!isAuthenticated) {
    return (
      <Box sx={{ p: 3 }}>
        <Alert severity="warning">
          Please log in to access this page.
        </Alert>
      </Box>
    );
  }

  if (!isTDC) {
    return (
      <Box sx={{ p: 3 }}>
        <Alert severity="error">
          Only TDC (Training Data Consumer) users can create contracts. 
          Your role is: {currentUser?.partyType}
        </Alert>
      </Box>
    );
  }

  // Show loading state while fetching data
  if (datasetsLoading) {
    return (
      <Box sx={{ p: 3 }}>
        <Typography variant="h4" gutterBottom>
          Create Contract
        </Typography>
        <CircularProgress />
        <Typography variant="body1" sx={{ mt: 2 }}>
          Loading datasets...
        </Typography>
      </Box>
    );
  }

  /**
   * Handle next step in the stepper
   */
  const handleNext = async () => {
    if (activeStep === 0 && !selectedTemplate) {
      toast.error('Please select a contract template before proceeding');
      return;
    }
    
    if (activeStep === 1 && selectedDatasets.length === 0) {
      toast.error('Please select at least one dataset');
      return;
    }
    
    if (activeStep === 1 && selectedDatasets.length > 3) {
      toast.error('You can only select up to 3 datasets');
      return;
    }
    
    if (activeStep === 2 && !isFormValid()) {
      toast.error('Please fill in all required fields');
      return;
    }

    // Advance first, then generate preview on the Review step (case 3 shows a spinner).
    // Awaiting preview here blocked the UI and raced Playwright clicks.
    if (activeStep === 2) {
      setActiveStep((prevStep) => prevStep + 1);
      void generatePreview();
      return;
    }
    
    setActiveStep((prevStep) => prevStep + 1);
  };

  /**
   * Handle previous step in the stepper
   */
  const handleBack = () => {
    setContractCreationError(null);
    setActiveStep((prevStep) => prevStep - 1);
  };

  /**
   * Validate form data
   */
  const isFormValid = () => {
    // Check if at least one dataset is selected
    if (selectedDatasets.length === 0) {
      return false;
    }

    // Check if all selected datasets have prices (fall back to catalog price)
    const allDatasetsHavePrices = selectedDatasets.every((dataset) => {
      const raw = datasetPrices[dataset.id] ?? dataset.price;
      const n = parseFloat(raw);
      return Number.isFinite(n) && n > 0;
    });

    if (!allDatasetsHavePrices) {
      return false;
    }

    // Check contract data
    if (!contractData.duration || !contractData.termsAndConditions) {
      return false;
    }

    return true;
  };

  /**
   * Generate preview of legal document and smart contract
   */
  const generatePreview = async () => {
    if (selectedDatasets.length === 0) {
      toast.error('Please select at least one dataset');
      return false;
    }

    setIsGeneratingPreview(true);
    toast.loading('Generating preview...', { id: 'preview-generation' });

    try {
      // Prepare dataset selections for the preview API
      const datasetSelections = selectedDatasets.map(dataset => ({
        datasetId: dataset.datasetId,
        individualPrice: parseFloat(datasetPrices[dataset.id])
      }));

      const previewPayload = {
        datasetSelections,
        duration: parseInt(contractData.duration),
        termsAndConditions: contractData.termsAndConditions,
        contractType: 'AI_TRAINING',
        privacyRequirements: {
          maxPrivacyLoss: trainingParams.maxPrivacyLoss,
          minAccuracy: trainingParams.minAccuracy,
          differentialPrivacy: trainingParams.differentialPrivacy,
          federatedLearning: trainingParams.federatedLearning,
          secureMultiPartyComputation: trainingParams.secureMultiPartyComputation
        }
      };

      console.log('📝 Generating multi-TDP preview with payload:', previewPayload);
      
      // Call the multi-TDP preview API
      const previewResponse = await apiService.previewMultiTDPRicardianContract(previewPayload);
      
      console.log('📝 Preview response:', previewResponse);
      
      if (previewResponse.success) {
        // Normalize multi-TDP preview payload to the shape the Review step renders.
        const rawLegal = previewResponse.legalDocument || {};
        const rawSmart = previewResponse.smartContractData || {};
        const nested = rawLegal.legalDocument && typeof rawLegal.legalDocument === 'object'
          ? rawLegal.legalDocument
          : rawLegal;
        const parties = nested.parties || rawLegal.parties || {};
        const dataProvider =
          parties.dataProvider ||
          (Array.isArray(parties.dataProviders) ? parties.dataProviders[0] : null) ||
          {};
        const modelTrainer = parties.modelTrainer || {};
        const normalizedLegal = {
          metadata: {
            contractId:
              rawLegal.metadata?.contractId ||
              rawSmart.contractId ||
              `preview-${Date.now()}`,
            legalDocumentHash:
              rawLegal.metadata?.legalDocumentHash ||
              rawSmart.deploymentData?.legalDocumentHash ||
              null,
            ricardianSignature: rawLegal.metadata?.ricardianSignature || null,
          },
          legalDocument: {
            effectiveDate: nested.effectiveDate || rawLegal.effectiveDate,
            expirationDate: nested.expirationDate || rawLegal.expirationDate,
            parties: {
              dataProvider: {
                name: dataProvider.name || dataProvider.email || 'TDP',
                email: dataProvider.email || null,
              },
              modelTrainer: {
                name: modelTrainer.name || modelTrainer.email || 'TDC',
                email: modelTrainer.email || null,
              },
            },
          },
        };
        setLegalDocument(normalizedLegal);
        setSmartContractData(rawSmart);
        console.log('✅ Preview data set:', {
          legalDocument: normalizedLegal,
          smartContractData: rawSmart
        });
        toast.success('Preview generated successfully!', { id: 'preview-generation' });
        return true;
      } else {
        throw new Error('Preview generation failed');
      }
    } catch (error) {
      console.error('❌ Error generating preview:', error);
      console.error('❌ Error details:', {
        message: error.message,
        response: error.response?.data,
        status: error.response?.status
      });
      toast.error(`Failed to generate preview: ${error.message}`, { id: 'preview-generation' });
      return false;
    } finally {
      setIsGeneratingPreview(false);
    }
  };

  /**
   * Handle dataset selection/deselection
   * @param {Object} dataset - Selected dataset object
   */
  const handleDatasetToggle = (dataset) => {
    console.log('🔍 Toggling dataset:', dataset);
    console.log('🔍 Dataset owner info:', dataset.owner);
    
    const isSelected = selectedDatasets.some(d => d.id === dataset.id);
    
    if (isSelected) {
      // Remove dataset
      setSelectedDatasets(prev => prev.filter(d => d.id !== dataset.id));
      setDatasetPrices(prev => {
        const newPrices = { ...prev };
        delete newPrices[dataset.id];
        return newPrices;
      });
    } else {
      // Add dataset (check limit)
      if (selectedDatasets.length >= 3) {
        toast.error('You can only select up to 3 datasets');
        return;
      }
      
      setSelectedDatasets(prev => [...prev, dataset]);
      // Set default price to dataset's base price
      setDatasetPrices(prev => ({
        ...prev,
        [dataset.id]: dataset.price.toString()
      }));
    }
  };

  /**
   * Handle price change for a specific dataset
   * @param {number} datasetId - Dataset ID
   * @param {string} price - New price
   */
  const handlePriceChange = (datasetId, price) => {
    setDatasetPrices(prev => ({
      ...prev,
      [datasetId]: price
    }));
  };

  /**
   * Handle contract creation
   */
  const handleCreateContract = async () => {
    try {
      setContractCreationError(null);
      
      // Prepare contract data for regular contract creation API
      const parsedTspId = selectedTsp && /^\d+$/.test(String(selectedTsp))
        ? parseInt(String(selectedTsp), 10)
        : null;
      const selectedTspUser = availableTspUsers.find(
        (u) =>
          String(u.id) === String(selectedTsp) ||
          (u.depaId != null && String(u.depaId) === String(selectedTsp))
      );
      const tspSelectionKey = selectedTspUser?.depaId || selectedTspUser?.id || selectedTsp;
      const resolvedTspCloudProvider =
        selectedTspCloudProviders[tspSelectionKey] ||
        selectedTspCloudProviders[selectedTspUser?.id] ||
        selectedTspUser?.cloudProviders?.[0] ||
        selectedCloudProvider ||
        null;
      const parsedModelId = selectedAiModels ? parseInt(String(selectedAiModels), 10) : NaN;
      const contractPayload = {
        termsAndConditions: contractData.termsAndConditions || `Contract for ${selectedDatasets.map(d => d.name).join(', ')} - AI training contract using ${selectedDatasets.length} dataset(s)`,
        price: parseFloat(contractData.price) || 0,
        duration: parseInt(contractData.duration) || 90,
        datasetSelections: selectedDatasets.map((dataset) => ({
          datasetId: dataset.datasetId,
          // Wizard stores negotiated prices in datasetPrices[dataset.id]; dataset.price is catalog default only.
          individualPrice: parseFloat(String(datasetPrices[dataset.id] ?? dataset.price ?? '0')),
        })),
        // Fix: Convert single selectedAiModels string to array
        aiModelIds: Number.isFinite(parsedModelId) ? [parsedModelId] : [],
        // Pass the complete environmentSpecs object
        environmentSpecs: environmentSpecs || {
          infrastructure: {
            computeType: 'confidential-vm',
            memoryGB: 32,
            cpuCores: 8,
            gpuType: null,
            gpuCount: 0,
            confidentialGpu: false
          },
          security: {
            attestationRequired: true,
            encryptionAtRest: true,
            encryptionInTransit: true,
            networkIsolation: true
          },
          kms: {
            provider: 'azure-key-vault',
            keyName: 'training-data-key',
            region: 'eastus'
          }
        },
        // Extract comprehensive training parameters from trainingEnvironment
        trainingParams: {
          // Core training parameters (match backend expectations)
          maxEpochs: trainingEnvironment?.trainingSpecifications?.training?.hyperparameters?.epochs || 100,
          batchSize: trainingEnvironment?.trainingSpecifications?.training?.hyperparameters?.batchSize || 32,
          learningRate: trainingEnvironment?.trainingSpecifications?.training?.hyperparameters?.learningRate || 0.001,
          // Model specifications
          modelType: trainingEnvironment?.trainingSpecifications?.modelType || 'Not specified',
          modelName: 'Training Model', // Default model name
          framework: trainingEnvironment?.trainingSpecifications?.architecture?.framework || 'Not specified',
          architecture: trainingEnvironment?.trainingSpecifications?.architecture?.model || 'Not specified',
          parameters: trainingEnvironment?.trainingSpecifications?.architecture?.parameters || 'Not specified',
          // Privacy techniques (match backend expectations)
          privacyTechnique: Array.isArray(trainingEnvironment?.trainingSpecifications?.privacy?.techniques) 
            ? trainingEnvironment.trainingSpecifications.privacy.techniques.join(', ') 
            : 'Not specified',
          // Validation metrics
          validationMetrics: trainingEnvironment?.trainingSpecifications?.training?.validation?.targetAccuracy 
            ? [`Target Accuracy: ${trainingEnvironment.trainingSpecifications.training.validation.targetAccuracy}`]
            : [],
          // Privacy parameters
          maxPrivacyLoss: trainingEnvironment?.trainingSpecifications?.privacy?.maxPrivacyLoss || 'Not specified',
          minAccuracy: trainingEnvironment?.trainingSpecifications?.privacy?.minAccuracy || 'Not specified',
          gpuCount: environmentSpecs?.compute?.gpuCount || 0,
          gpuType: environmentSpecs?.compute?.gpuType || null,
          confidentialGpu: environmentSpecs?.compute?.confidentialGpu === true,
          differentialPrivacy: trainingEnvironment?.trainingSpecifications?.privacy?.differentialPrivacy || null,
          federatedLearning: trainingEnvironment?.trainingSpecifications?.privacy?.federatedLearning || null,
          secureMultiPartyComputation: trainingEnvironment?.trainingSpecifications?.privacy?.secureMultiPartyComputation || null,
          // Infrastructure specs from trainingEnvironment
          computeSpecs: {
            cpu: trainingEnvironment?.tspPlatform?.infrastructure?.compute?.specifications?.cpu || 'Not specified',
            memory: trainingEnvironment?.tspPlatform?.infrastructure?.compute?.specifications?.memory || 'Not specified',
            gpu: trainingEnvironment?.tspPlatform?.infrastructure?.compute?.specifications?.gpu || 'Not specified',
            storage: trainingEnvironment?.tspPlatform?.infrastructure?.compute?.specifications?.storage || 'Not specified'
          }
        },
        // Add KMS configurations from environmentSpecs (OCI Vault uses OCI_VAULT + vaultOcid)
        kmsConfigs: (() => {
          const kms = environmentSpecs?.kms;
          const isOci =
            String(resolvedTspCloudProvider || '').toUpperCase() === 'OCI' ||
            String(kms?.provider || '').toLowerCase().includes('oci');
          if (isOci && kms) {
            return {
              provider: 'OCI_VAULT',
              vaultOcid: kms.vaultOcid || kms.keyVault || null,
              masterKeyOcid: kms.keyId || null,
              region: kms.region || environmentSpecs?.infrastructure?.region || 'us-ashburn-1',
              algorithm: kms.algorithm || 'AES-256-GCM',
              rotationPeriod: kms.rotationPeriod || 90,
              secretManager: 'OCI_VAULT',
              computeType: environmentSpecs?.infrastructure?.computeType || 'confidential-vm',
              spiffeId: environmentSpecs?.infrastructure?.spiffeId || null,
              okeCluster: environmentSpecs?.infrastructure?.okeCluster || null,
              trainingNamespace: environmentSpecs?.infrastructure?.trainingNamespace || null,
              objectStorage: environmentSpecs?.infrastructure?.objectStorage || null,
            };
          }
          return (
            kms || {
              provider: 'azure-key-vault',
              keyName: 'training-data-key',
              region: 'eastus',
            }
          );
        })(),
        // Add TSP ID if selected
        tspId: Number.isFinite(parsedTspId) ? parsedTspId : null,
        tspCloudProvider: resolvedTspCloudProvider,
      };

      // Validate contract data using Value Objects
      console.log('🔍 Validating contract data with Value Objects...');
      const validation = validationService.validateContractForm(contractPayload);
      
      if (!validation.isValid) {
        const errorMessages = Object.values(validation.errors).join(', ');
        console.error('❌ Contract validation failed:', validation.errors);
        setContractCreationError(`Validation failed: ${errorMessages}`);
        toast.error(`Validation failed: ${errorMessages}`);
        return;
      }

      console.log('✅ Contract validation passed with Value Objects');
      console.log('📝 Creating contract with SCITT CCF integration:', contractPayload);
      createRicardianContractMutation.mutate(contractPayload);
    } catch (error) {
      console.error('Contract creation error:', error);
      setContractCreationError(error.message);
      toast.error('Failed to create contract');
    }
  };

  const saveContractLocally = () => {
    if (!createdContract) return;
    
    const contractData = {
      contract: createdContract.contract,
      legalDocument: createdContract.legalDocument,
      smartContractData: createdContract.smartContractData,
      timestamp: new Date().toISOString()
    };
    
    const blob = new Blob([JSON.stringify(contractData, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ricardian-contract-${createdContract.contract.contractId}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    
    toast.success('Contract document saved locally!');
  };

  const saveLegalDocument = () => {
    if (!createdContract?.legalDocument) return;
    
    const legalDoc = createdContract.legalDocument;
    const blob = new Blob([JSON.stringify(legalDoc, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `legal-document-${createdContract.contract.contractId}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    
    toast.success('Legal document saved locally!');
  };

  /**
   * Render step content based on current step
   */
  const renderStepContent = (step) => {
    switch (step) {
      case 0:
        return (
          <Box>
            <Typography variant="h6" gutterBottom>
              Select Contract Template
            </Typography>
            
            <Typography variant="body1" color="text.secondary" paragraph>
              Choose a contract template that best fits your needs. Templates provide predefined terms, 
              pricing structures, and compliance settings.
            </Typography>

            {selectedTemplate && (
              <Alert severity="info" sx={{ mb: 2 }}>
                <strong>Selected Template:</strong> {selectedTemplate.name} - {selectedTemplate.description}
              </Alert>
            )}

            <ContractTemplateSelector
              selectedTemplate={selectedTemplate}
              onTemplateSelect={(template) => {
                setSelectedTemplate(template);
                // Pre-fill some fields based on template
                if (template.standardDuration) {
                  setContractData(prev => ({
                    ...prev,
                    duration: template.standardDuration.toString()
                  }));
                }
                if (template.termsAndConditions) {
                  setContractData(prev => ({
                    ...prev,
                    termsAndConditions: template.termsAndConditions
                  }));
                }
              }}
              dataset={selectedDatasets[0]} // Use first dataset for recommendations
              userPreferences={{
                category: selectedTemplate?.category,
                duration: parseInt(contractData.duration) || 90,
                budget: 1000 // Default budget
              }}
              showRecommendations={true}
            />
          </Box>
        );
      
      case 1:
        return (
          <Box>
            <Typography 
              variant="h4" 
              gutterBottom 
              sx={{ 
                fontWeight: 600, 
                                color: 'primary.main',
                mb: 3
              }}
            >
              Contract Details & Dataset Selection
            </Typography>
            
            <Grid container spacing={4}>
              {/* Contract Details Section */}
              <Grid item xs={12}>
                <Card elevation={0} sx={{ mb: 3 }}>
                  <CardContent sx={{ p: 4 }}>
                    <Typography 
                      variant="h5" 
                      gutterBottom
                      sx={{ 
                        fontWeight: 600,
                                                color: 'text.primary',
                        mb: 3
                      }}
                    >
                      Contract Details
                    </Typography>
                    
                    <Grid container spacing={3}>
                      <Grid item xs={12} md={6}>
                        <FormControl fullWidth>
                      <InputLabel id="ricardian-ai-models-label">AI Models</InputLabel>
                      

                      
                      <Select
                        labelId="ricardian-ai-models-label"
                        id="ricardian-ai-models-select"
                        value={selectedAiModels}
                        onChange={(e) => setSelectedAiModels(e.target.value)}
                        label="AI Models"
                        renderValue={(selected) => {
                          if (!selected) return 'Select an AI model (optional)';
                          const model = aiModelsResponse?.models?.find(m => m.id === selected);
                          return model?.name || selected;
                        }}
                      >
                        <MenuItem value="">
                          <ListItemText 
                            primary="No AI Model (Optional)"
                            secondary="Proceed without selecting an AI model"
                          />
                        </MenuItem>
                        {(aiModelsResponse?.models || []).map((model) => {
                          const modelHf = extractHfFromModel(model);
                          const archLabel = modelHf
                            ? `${model.type} — Hub: ${modelHf.repoId}`
                            : `${model.type} - ${model.architecture}`;
                          return (
                          <MenuItem key={model.id} value={model.id}>
                            <ListItemText 
                              primary={model.name}
                              secondary={archLabel}
                            />
                          </MenuItem>
                          );
                        })}
                      </Select>
                          <Typography variant="caption" color="text.secondary" display="block">
                            Select an AI model to be used in this contract (optional)
                          </Typography>
                          {selectedModelHfRef && (
                            <Box sx={{ mt: 1 }}>
                              <HuggingfaceHubBadge hfRef={selectedModelHfRef} />
                              <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>
                                Local Docker training loads this base model from the Hub at job time.
                              </Typography>
                            </Box>
                          )}
                        </FormControl>
                      </Grid>
                      
                      <Grid item xs={12} md={6}>
                        <TextField
                          fullWidth
                          label="Price (USD)"
                          type="number"
                          value={contractData.price}
                          onChange={(e) => setContractData({ ...contractData, price: e.target.value })}
                          helperText="Total contract cost in USD"
                          sx={{ 
                            '& .MuiInputLabel-root': { 
                                                            fontWeight: 500 
                            }
                          }}
                        />
                      </Grid>
                      
                      <Grid item xs={12} md={6}>
                        <TextField
                          fullWidth
                          label="Duration (days)"
                          type="number"
                          value={contractData.duration}
                          onChange={(e) => setContractData({ ...contractData, duration: e.target.value })}
                          helperText="Contract execution timeline in days"
                          sx={{ 
                            '& .MuiInputLabel-root': { 
                                                            fontWeight: 500 
                            }
                          }}
                        />
                      </Grid>
                      
                      <Grid item xs={12}>
                        <TextField
                          fullWidth
                          label="Terms and Conditions"
                          multiline
                          rows={4}
                          value={contractData.termsAndConditions}
                          onChange={(e) => setContractData({ ...contractData, termsAndConditions: e.target.value })}
                          helperText="Legal terms and conditions for the contract"
                          sx={{ 
                            '& .MuiInputLabel-root': { 
                                                            fontWeight: 500 
                            }
                          }}
                        />
                      </Grid>
                    </Grid>
                  </CardContent>
                </Card>
              </Grid>

              {/* Privacy & Accuracy Requirements Section */}
              <Grid item xs={12}>
                <Card elevation={0} sx={{ mb: 3 }}>
                  <CardContent sx={{ p: 4 }}>
                    <Typography 
                      variant="h5" 
                      gutterBottom
                      sx={{ 
                        fontWeight: 600,
                                                color: 'text.primary',
                        mb: 3
                      }}
                    >
                      Privacy & Accuracy Requirements
                    </Typography>
                    
                    <Grid container spacing={3}>
                      <Grid item xs={12} md={4}>
                        <TextField
                          fullWidth
                          label="Maximum Privacy Loss (ε)"
                          type="number"
                          inputProps={{ step: 0.01, min: 0.01, max: 1.0 }}
                          value={trainingParams.maxPrivacyLoss}
                          onChange={(e) => setTrainingParams({ 
                            ...trainingParams, 
                            maxPrivacyLoss: parseFloat(e.target.value) 
                          })}
                          helperText="Differential privacy epsilon parameter (0.01-1.0, lower = more private)"
                          sx={{ 
                            '& .MuiInputLabel-root': { 
                                                            fontWeight: 500 
                            }
                          }}
                        />
                      </Grid>
                      
                      <Grid item xs={12} md={4}>
                        <TextField
                          fullWidth
                          label="Minimum Accuracy (%)"
                          type="number"
                          inputProps={{ step: 0.1, min: 50, max: 99.9 }}
                          value={trainingParams.minAccuracy * 100}
                          onChange={(e) => setTrainingParams({ 
                            ...trainingParams, 
                            minAccuracy: parseFloat(e.target.value) / 100 
                          })}
                          helperText="Minimum required model accuracy (50%-99.9%)"
                          sx={{ 
                            '& .MuiInputLabel-root': { 
                                                            fontWeight: 500 
                            }
                          }}
                        />
                      </Grid>

                      
                      <Grid item xs={12} md={4}>
                        <FormControl fullWidth>
                          <InputLabel sx={{ 
                                                        fontWeight: 500 
                          }}>Privacy Technique</InputLabel>
                      <Select
                        value={trainingParams.differentialPrivacy.enabled ? 'differential-privacy' : 
                               trainingParams.federatedLearning.enabled ? 'federated-learning' :
                               trainingParams.secureMultiPartyComputation.enabled ? 'secure-mpc' : 'differential-privacy'}
                        onChange={(e) => {
                          const selected = e.target.value;
                          setTrainingParams({
                            ...trainingParams,
                            differentialPrivacy: {
                              ...trainingParams.differentialPrivacy,
                              enabled: selected === 'differential-privacy'
                            },
                            federatedLearning: {
                              ...trainingParams.federatedLearning,
                              enabled: selected === 'federated-learning'
                            },
                            secureMultiPartyComputation: {
                              ...trainingParams.secureMultiPartyComputation,
                              enabled: selected === 'secure-mpc'
                            }
                          });
                        }}
                        label="Privacy Technique"
                      >
                        <MenuItem value="differential-privacy">
                          <ListItemText 
                            primary="Differential Privacy"
                            secondary="Adds noise to protect individual data"
                          />
                        </MenuItem>
                        <MenuItem value="federated-learning">
                          <ListItemText 
                            primary="Federated Learning"
                            secondary="Train model without sharing raw data"
                          />
                        </MenuItem>
                        <MenuItem value="secure-mpc">
                          <ListItemText 
                            primary="Secure Multi-Party Computation"
                            secondary="Compute on encrypted data"
                          />
                        </MenuItem>
                      </Select>
                          <Typography variant="caption" color="text.secondary">
                            Select the primary privacy-preserving technique to be used
                          </Typography>
                        </FormControl>
                      </Grid>
                    </Grid>

                    {trainingParams.differentialPrivacy.enabled && (
                      <Box sx={{ mt: 2, p: 2, bgcolor: 'grey.50', borderRadius: 1 }}>
                        <Typography variant="subtitle2" gutterBottom>
                          Differential Privacy Settings
                        </Typography>
                        <Grid container spacing={2}>
                          <Grid item xs={6}>
                            <TextField
                              fullWidth
                              label="Epsilon (ε)"
                              type="number"
                              inputProps={{ step: 0.01, min: 0.01, max: 1.0 }}
                              value={trainingParams.differentialPrivacy.epsilon}
                              onChange={(e) => setTrainingParams({
                                ...trainingParams,
                                differentialPrivacy: {
                                  ...trainingParams.differentialPrivacy,
                                  epsilon: parseFloat(e.target.value)
                                }
                              })}
                              size="small"
                            />
                          </Grid>
                          <Grid item xs={6}>
                            <TextField
                              fullWidth
                              label="Delta (δ)"
                              type="number"
                              inputProps={{ step: 1e-6, min: 1e-6, max: 1e-3 }}
                              value={trainingParams.differentialPrivacy.delta}
                              onChange={(e) => setTrainingParams({
                                ...trainingParams,
                                differentialPrivacy: {
                                  ...trainingParams.differentialPrivacy,
                                  delta: parseFloat(e.target.value)
                                }
                              })}
                              size="small"
                            />
                          </Grid>
                        </Grid>
                      </Box>
                    )}

                    {trainingParams.federatedLearning.enabled && (
                      <Box sx={{ mt: 2, p: 2, bgcolor: 'grey.50', borderRadius: 1 }}>
                        <Typography variant="subtitle2" gutterBottom>
                          Federated Learning Settings
                        </Typography>
                        <TextField
                          fullWidth
                          label="Communication Rounds"
                          type="number"
                          inputProps={{ min: 10, max: 1000 }}
                          value={trainingParams.federatedLearning.communicationRounds}
                          onChange={(e) => setTrainingParams({
                            ...trainingParams,
                            federatedLearning: {
                              ...trainingParams.federatedLearning,
                              communicationRounds: parseInt(e.target.value)
                            }
                          })}
                          size="small"
                          margin="normal"
                        />
                      </Box>
                    )}

                    <Alert severity="info" sx={{ mt: 2 }}>
                      <Typography variant="body2">
                        <strong>Privacy-Accuracy Trade-off:</strong> Lower privacy loss (ε) provides better privacy but may reduce model accuracy. 
                        Higher minimum accuracy requirements may limit privacy protection.
                      </Typography>
                    </Alert>
                  </CardContent>
                </Card>
              </Grid>

              {/* Dataset Selection Section */}
              <Grid item xs={12}>
                <Card elevation={0}>
                  <CardContent sx={{ p: 4 }}>
                    <Typography 
                      variant="h5" 
                      gutterBottom
                      sx={{ 
                        fontWeight: 600,
                                                color: 'text.primary',
                        mb: 3
                      }}
                    >
                      Select Datasets (1-3)
                    </Typography>
                    
                    <Typography 
                      variant="body1" 
                      color="text.secondary" 
                      paragraph
                      sx={{ 
                                                mb: 3
                      }}
                    >
                      Choose 1 to 3 AI training datasets from any Training Data Providers (TDPs).
                      You can select multiple datasets from the same TDP if needed.
                    </Typography>

                    {selectedModel && modelTaskType && (
                      <Alert severity="info" sx={{ mb: 2 }}>
                        Filtering datasets for <strong>{modelTaskType}</strong> models based on the selected AI model (
                        <strong>{selectedModel.name}</strong>).
                      </Alert>
                    )}
                    
                    <MultiDatasetSelector
                      datasets={compatibleDatasets}
                      selectedDatasets={selectedDatasets}
                      datasetPrices={datasetPrices}
                      onDatasetToggle={handleDatasetToggle}
                      onPriceChange={handlePriceChange}
                      maxDatasets={3}
                    />

                    {selectedDatasetHfRefs.length > 0 && (
                      <Alert severity="info" sx={{ mt: 2 }}>
                        <AlertTitle>Hugging Face Hub references</AlertTitle>
                        {selectedDatasetHfRefs.length === 1 ? (
                          <Typography variant="body2">
                            <strong>{selectedDatasetHfRefs[0].dataset.name}</strong> points to Hub dataset{' '}
                            <strong>{selectedDatasetHfRefs[0].hfRef.repoId}</strong>. Local-docker training can
                            download it at run time (no upload required).
                          </Typography>
                        ) : (
                          <Box component="ul" sx={{ m: 0, pl: 2 }}>
                            {selectedDatasetHfRefs.map(({ dataset, hfRef }) => (
                              <li key={dataset.id}>
                                <Typography variant="body2" component="span">
                                  {dataset.name} → <strong>{hfRef.repoId}</strong>
                                </Typography>
                              </li>
                            ))}
                          </Box>
                        )}
                      </Alert>
                    )}
                  </CardContent>
                </Card>
              </Grid>
            </Grid>
          </Box>
        );

      case 2: {
        const selectedTspUser = availableTspUsers.find(
          (u) =>
            String(u.id) === String(selectedTsp) ||
            (u.depaId != null && String(u.depaId) === String(selectedTsp))
        );
        const tspSelectionKey = selectedTspUser?.depaId || selectedTspUser?.id || selectedTsp;
        const wizardProvider = String(
          selectedTspCloudProviders[tspSelectionKey] ||
            selectedTspCloudProviders[selectedTspUser?.id] ||
            selectedTspUser?.cloudProviders?.[0] ||
            selectedCloudProvider ||
            ''
        );
        const cloudAccountProvider =
          wizardProvider === 'Azure' || wizardProvider === 'GCP' || wizardProvider === 'OnPrem'
            ? wizardProvider
            : '';
        const cloudAccount = (environmentSpecs.cloudAccounts && environmentSpecs.cloudAccounts[cloudAccountProvider]) || {};
        return (
          <Box>
            <Typography 
              variant="h4" 
              gutterBottom 
              sx={{ 
                fontWeight: 600, 
                                color: 'primary.main',
                mb: 3
              }}
            >
              Configure Environment & TSP
            </Typography>
            
            <Grid container spacing={4}>
              {/* TSP Selection Section */}
              <Grid item xs={12}>
                <Card elevation={0} sx={{ mb: 3 }}>
                  <CardContent sx={{ p: 4 }}>
                    <Typography 
                      variant="h5" 
                      gutterBottom
                      sx={{ 
                        fontWeight: 600,
                                                color: 'text.primary',
                        mb: 3
                      }}
                    >
                      TSP Selection (Required)
                    </Typography>
                    
                    <Typography 
                      variant="body1" 
                      color="text.secondary" 
                      paragraph
                      sx={{ 
                                                mb: 3
                      }}
                    >
                      All TSPs are displayed below. Use the cloud provider filter to find providers that support specific cloud services.
                    </Typography>
                    
                    <Grid container spacing={2}>
                      <Grid item xs={12} md={4}>
                        <FormControl fullWidth>
                          <InputLabel>Filter by Cloud Provider</InputLabel>
                          <Select
                            value={selectedCloudProvider}
                            onChange={(e) => setSelectedCloudProvider(e.target.value)}
                            label="Filter by Cloud Provider"
                          >
                            <MenuItem value="">
                              <em>All Cloud Providers</em>
                            </MenuItem>
                            <MenuItem value="Local">Local (Docker)</MenuItem>
                            <MenuItem value="OnPrem">Enterprise Linux (On-Premises)</MenuItem>
                            <MenuItem value="AWS">AWS</MenuItem>
                            <MenuItem value="Azure">Azure</MenuItem>
                            <MenuItem value="GCP">GCP</MenuItem>
                            <MenuItem value="OCI">OCI (confidential compute)</MenuItem>
                          </Select>
                        </FormControl>
                      </Grid>
                    </Grid>
                    
                    <Box sx={{ mt: 2 }}>
                      <Typography variant="subtitle2" gutterBottom>
                        Available TSPs:
                      </Typography>
                      <MultiTSPSelector
                        tspUsers={availableTspUsers}
                        selectedTsp={selectedTsp}
                        onTspToggle={(tspId) => setSelectedTsp(tspId == null ? '' : String(tspId))}
                        selectedCloudProvider={selectedCloudProvider}
                        onCloudProviderChange={setSelectedCloudProvider}
                        onTspCloudProviderSelect={(tspKey, provider) => {
                          setSelectedTspCloudProviders((prev) => ({
                            ...prev,
                            [tspKey]: provider,
                          }));
                        }}
                        tspCloudProviderSelections={selectedTspCloudProviders}
                      />
                    </Box>
                  </CardContent>
                </Card>
              </Grid>

              {/* Environment Specifications Section */}
              <Grid item xs={12}>
                <Card elevation={0}>
                  <CardContent sx={{ p: 4 }}>
                    <Typography 
                      variant="h5" 
                      gutterBottom
                      sx={{ 
                        fontWeight: 600,
                                                color: 'text.primary',
                        mb: 3
                      }}
                    >
                      Environment Specifications
                    </Typography>
                    
                    <Grid container spacing={3}>
                      <Grid item xs={12} md={6}>
                        <FormControl fullWidth>
                          <InputLabel>Environment Type</InputLabel>
                          <Select
                            value={environmentSpecs.type}
                            onChange={(e) => handleEnvironmentSpecChange('type', e.target.value)}
                            label="Environment Type"
                          >
                            <MenuItem value="cloud">Cloud Environment</MenuItem>
                            <MenuItem value="on-premise">On-Premise</MenuItem>
                            <MenuItem value="hybrid">Hybrid</MenuItem>
                          </Select>
                        </FormControl>
                      </Grid>
                      
                      <Grid item xs={12} md={6}>
                        <TextField
                          fullWidth
                          label="Instance Type"
                          value={environmentSpecs.instanceType}
                          onChange={(e) => handleEnvironmentSpecChange('instanceType', e.target.value)}
                          placeholder="e.g., t3.large, Standard_D4s_v3"
                        />
                      </Grid>
                      
                      <Grid item xs={12} md={6}>
                        <TextField
                          fullWidth
                          label="CPU Requirements"
                          value={environmentSpecs.cpu}
                          onChange={(e) => handleEnvironmentSpecChange('cpu', e.target.value)}
                          placeholder="e.g., 4 cores"
                        />
                      </Grid>
                      
                      <Grid item xs={12} md={6}>
                        <TextField
                          fullWidth
                          label="Memory Requirements"
                          value={environmentSpecs.memory}
                          onChange={(e) => handleEnvironmentSpecChange('memory', e.target.value)}
                          placeholder="e.g., 16 GB"
                        />
                      </Grid>
                      
                      <Grid item xs={12} md={6}>
                        <TextField
                          fullWidth
                          label="Storage Requirements"
                          value={environmentSpecs.storage}
                          onChange={(e) => handleEnvironmentSpecChange('storage', e.target.value)}
                          placeholder="e.g., 100 GB SSD"
                        />
                      </Grid>
                      
                      <Grid item xs={12} md={6}>
                        <FormControl fullWidth>
                          <InputLabel>GPU Type</InputLabel>
                          <Select
                            value={environmentSpecs.gpu}
                            onChange={(e) => handleGpuSelection(e.target.value)}
                            label="GPU Type"
                          >
                            <MenuItem value="">None</MenuItem>
                            <MenuItem value="nvidia-tesla-v100">NVIDIA Tesla V100</MenuItem>
                            <MenuItem value="nvidia-tesla-t4">NVIDIA Tesla T4</MenuItem>
                            <MenuItem value="nvidia-a100">NVIDIA A100</MenuItem>
                            <MenuItem value="nvidia-rtx-3080">NVIDIA RTX 3080</MenuItem>
                            <MenuItem value="amd-radeon-instinct">AMD Radeon Instinct</MenuItem>
                          </Select>
                        </FormControl>
                      </Grid>
                      {environmentSpecs.gpu && (
                        <Grid item xs={12} md={6}>
                          <TextField
                            fullWidth
                            label="Number of GPUs"
                            type="number"
                            value={environmentSpecs.compute?.gpuCount || 1}
                            onChange={(e) => handleGpuCountChange(parseInt(e.target.value, 10))}
                            inputProps={{ min: 1, max: 8 }}
                          />
                        </Grid>
                      )}
                      {environmentSpecs.gpu && (
                        <Grid item xs={12}>
                          <FormControlLabel
                            control={
                              <Checkbox
                                checked={environmentSpecs.compute?.confidentialGpu === true}
                                onChange={(e) => handleConfidentialGpuChange(e.target.checked)}
                              />
                            }
                            label="Confidential GPU"
                          />
                          <FormHelperText>
                            The training Job requests this many nvidia.com/gpu devices. Confidential GPU also requires a node labeled can.gpu/mode=confidential. That label schedules the Job. It is not a verified GPU attestation.
                          </FormHelperText>
                        </Grid>
                      )}
                      
                      <Grid item xs={12}>
                        <TextField
                          fullWidth
                          label="Additional Environment Notes"
                          value={environmentSpecs.notes}
                          onChange={(e) => handleEnvironmentSpecChange('notes', e.target.value)}
                          multiline
                          rows={3}
                          placeholder="Any additional environment specifications or requirements..."
                        />
                      </Grid>
                    </Grid>
                    
                    <Typography 
                      variant="h5" 
                      gutterBottom 
                      sx={{ 
                        mt: 4, 
                        fontWeight: 600,
                                                color: 'text.primary',
                        mb: 3
                      }}
                    >
                      Key Management Service (KMS) Configuration
                    </Typography>
                    
                    <Grid container spacing={3}>
                      <Grid item xs={12} md={6}>
                        <FormControl fullWidth>
                          <InputLabel id="kms-provider-label">KMS Provider</InputLabel>
                          <Select
                            labelId="kms-provider-label"
                            value={environmentSpecs.kms?.provider || ''}
                            onChange={(e) => handleKmsConfigChange('provider', e.target.value)}
                            label="KMS Provider"
                            SelectDisplayProps={{ 'data-testid': 'kms-provider' }}
                          >
                            <MenuItem value="">None</MenuItem>
                            <MenuItem value="aws-kms">AWS KMS</MenuItem>
                            <MenuItem value="azure-keyvault">Azure Key Vault</MenuItem>
                            <MenuItem value="gcp-kms">Google Cloud KMS</MenuItem>
                            <MenuItem value="oci-vault">OCI Vault</MenuItem>
                            <MenuItem value="hashicorp-vault">HashiCorp Vault</MenuItem>
                            <MenuItem value="custom">Custom KMS</MenuItem>
                          </Select>
                        </FormControl>
                      </Grid>
                      
                      <Grid item xs={12} md={6}>
                        <TextField
                          fullWidth
                          label="Key ID / OCID / ARN"
                          inputProps={{ 'data-testid': 'kms-key-id' }}
                          value={environmentSpecs.kms?.keyId || ''}
                          onChange={(e) => handleKmsConfigChange('keyId', e.target.value)}
                          placeholder={
                            environmentSpecs.kms?.provider === 'oci-vault'
                              ? 'ocid1.key.oc1..'
                              : 'KMS Key ID or ARN'
                          }
                        />
                      </Grid>

                      {environmentSpecs.kms?.provider === 'oci-vault' && (
                        <>
                          <Grid item xs={12} md={6}>
                            <TextField
                              fullWidth
                              label="OCI Vault OCID"
                              value={environmentSpecs.kms?.vaultOcid || ''}
                              onChange={(e) => handleKmsConfigChange('vaultOcid', e.target.value)}
                              placeholder="ocid1.vault.oc1.."
                            />
                          </Grid>
                          <Grid item xs={12} md={6}>
                            <TextField
                              fullWidth
                              label="OCI region"
                              value={environmentSpecs.kms?.region || environmentSpecs.infrastructure?.region || ''}
                              onChange={(e) => handleKmsConfigChange('region', e.target.value)}
                              placeholder="us-ashburn-1"
                            />
                          </Grid>
                        </>
                      )}
                      
                      <Grid item xs={12} md={6}>
                        <TextField
                          fullWidth
                          label="Encryption Algorithm"
                          value={environmentSpecs.kms?.algorithm || ''}
                          onChange={(e) => handleKmsConfigChange('algorithm', e.target.value)}
                          placeholder="e.g., AES-256-GCM"
                        />
                      </Grid>
                      
                      <Grid item xs={12} md={6}>
                        <TextField
                          fullWidth
                          label="Key Rotation Period (days)"
                          type="number"
                          value={environmentSpecs.kms?.rotationPeriod || ''}
                          onChange={(e) => handleKmsConfigChange('rotationPeriod', e.target.value)}
                          placeholder="e.g., 90"
                        />
                      </Grid>
                    </Grid>

                    {cloudAccountProvider === 'Azure' && (
                      <>
                        <Typography variant="h5" gutterBottom sx={{ mt: 4, fontWeight: 600, color: 'text.primary', mb: 1 }}>
                          Azure cluster
                        </Typography>
                        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                          Name the TSP AKS cluster this contract trains on. The kubeconfig stays on the TSP user.
                        </Typography>
                        <Grid container spacing={3}>
                          <Grid item xs={12} md={6}>
                            <TextField fullWidth label="Subscription ID" value={cloudAccount.subscriptionId || ''} onChange={(e) => handleCloudAccountChange('Azure', 'subscriptionId', e.target.value)} />
                          </Grid>
                          <Grid item xs={12} md={6}>
                            <TextField fullWidth label="Resource group" value={cloudAccount.resourceGroup || ''} onChange={(e) => handleCloudAccountChange('Azure', 'resourceGroup', e.target.value)} />
                          </Grid>
                          <Grid item xs={12} md={6}>
                            <TextField fullWidth label="AKS cluster name" value={cloudAccount.clusterName || ''} onChange={(e) => handleCloudAccountChange('Azure', 'clusterName', e.target.value)} />
                          </Grid>
                          <Grid item xs={12} md={6}>
                            <TextField fullWidth label="Namespace" value={cloudAccount.namespace || ''} onChange={(e) => handleCloudAccountChange('Azure', 'namespace', e.target.value)} placeholder="contract-management" />
                          </Grid>
                          <Grid item xs={12} md={6}>
                            <TextField fullWidth label="Region" value={cloudAccount.location || ''} onChange={(e) => handleCloudAccountChange('Azure', 'location', e.target.value)} placeholder="eastus" />
                          </Grid>
                          <Grid item xs={12} md={6}>
                            <TextField fullWidth label="Storage account" value={cloudAccount.storageAccount || ''} onChange={(e) => handleCloudAccountChange('Azure', 'storageAccount', e.target.value)} />
                          </Grid>
                          <Grid item xs={12}>
                            <TextField fullWidth label="Key Vault URI" value={cloudAccount.keyVaultUri || ''} onChange={(e) => handleCloudAccountChange('Azure', 'keyVaultUri', e.target.value)} placeholder="https://example.vault.azure.net/" />
                          </Grid>
                        </Grid>
                      </>
                    )}

                    {cloudAccountProvider === 'GCP' && (
                      <>
                        <Typography variant="h5" gutterBottom sx={{ mt: 4, fontWeight: 600, color: 'text.primary', mb: 1 }}>
                          GCP cluster
                        </Typography>
                        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                          Name the TSP GKE cluster this contract trains on. The kubeconfig stays on the TSP user.
                        </Typography>
                        <Grid container spacing={3}>
                          <Grid item xs={12} md={6}>
                            <TextField fullWidth label="Project ID" value={cloudAccount.projectId || ''} onChange={(e) => handleCloudAccountChange('GCP', 'projectId', e.target.value)} />
                          </Grid>
                          <Grid item xs={12} md={6}>
                            <TextField fullWidth label="Location" value={cloudAccount.location || ''} onChange={(e) => handleCloudAccountChange('GCP', 'location', e.target.value)} placeholder="us-central1" />
                          </Grid>
                          <Grid item xs={12} md={6}>
                            <TextField fullWidth label="GKE cluster name" value={cloudAccount.clusterName || ''} onChange={(e) => handleCloudAccountChange('GCP', 'clusterName', e.target.value)} />
                          </Grid>
                          <Grid item xs={12} md={6}>
                            <TextField fullWidth label="Namespace" value={cloudAccount.namespace || ''} onChange={(e) => handleCloudAccountChange('GCP', 'namespace', e.target.value)} placeholder="contract-management" />
                          </Grid>
                          <Grid item xs={12}>
                            <TextField fullWidth label="GCS bucket" value={cloudAccount.bucket || ''} onChange={(e) => handleCloudAccountChange('GCP', 'bucket', e.target.value)} />
                          </Grid>
                        </Grid>
                      </>
                    )}

                    {cloudAccountProvider === 'OnPrem' && (
                      <>
                        <Typography variant="h5" gutterBottom sx={{ mt: 4, fontWeight: 600, color: 'text.primary', mb: 1 }}>
                          Enterprise Linux (On-Premises) clean room
                        </Typography>
                        <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                          Name the on-premises confidential Kubernetes cluster or KVM host. Kubeconfig and libvirt credentials stay on the TSP user.
                        </Typography>
                        <Grid container spacing={3}>
                          <Grid item xs={12} md={6}>
                            <TextField fullWidth label="Execution mode" value={cloudAccount.executionMode || ''} onChange={(e) => handleCloudAccountChange('OnPrem', 'executionMode', e.target.value)} placeholder="linux-coco-k8s or linux-kvm-snp" />
                          </Grid>
                          <Grid item xs={12} md={6}>
                            <TextField fullWidth label="Cluster name" value={cloudAccount.clusterName || ''} onChange={(e) => handleCloudAccountChange('OnPrem', 'clusterName', e.target.value)} />
                          </Grid>
                          <Grid item xs={12} md={6}>
                            <TextField fullWidth label="Namespace" value={cloudAccount.namespace || ''} onChange={(e) => handleCloudAccountChange('OnPrem', 'namespace', e.target.value)} placeholder="contract-management" />
                          </Grid>
                          <Grid item xs={12} md={6}>
                            <TextField fullWidth label="RuntimeClass" value={cloudAccount.runtimeClassName || ''} onChange={(e) => handleCloudAccountChange('OnPrem', 'runtimeClassName', e.target.value)} placeholder="kata-qemu-snp" />
                          </Grid>
                          <Grid item xs={12} md={6}>
                            <TextField fullWidth label="TEE hardware" value={cloudAccount.teeType || ''} onChange={(e) => handleCloudAccountChange('OnPrem', 'teeType', e.target.value)} placeholder="sev-snp or tdx" />
                          </Grid>
                          <Grid item xs={12} md={6}>
                            <TextField fullWidth label="Local AMD KDS cache URL" value={cloudAccount.kdsBaseUrl || ''} onChange={(e) => handleCloudAccountChange('OnPrem', 'kdsBaseUrl', e.target.value)} placeholder="https://kds-cache.corp.local/vcek/v1" />
                          </Grid>
                        </Grid>
                      </>
                    )}
                  </CardContent>
                </Card>
              </Grid>
            </Grid>
          </Box>
        );
      }

      case 3:
        return (
          <Box>
            <Typography variant="h6" gutterBottom>
              Review Legal Document & Smart Contract
            </Typography>
            
            <Grid container spacing={3}>
              <Grid item xs={12} md={6}>
                <Card>
                  <CardContent>
                    <Typography variant="h6" gutterBottom>
                      <DescriptionIcon sx={{ mr: 1 }} />
                      Legal Document Preview
                    </Typography>
                    
                    {isGeneratingPreview ? (
                      <Box sx={{ textAlign: 'center', py: 3 }}>
                        <CircularProgress size={40} sx={{ mb: 2 }} />
                        <Typography variant="body2" color="text.secondary">
                          Generating legal document...
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          Creating cryptographic binding and legal terms
                        </Typography>
                      </Box>
                    ) : legalDocument ? (
                      <Box>
                        <Typography variant="subtitle1" gutterBottom>
                          Contract ID: {legalDocument.metadata.contractId}
                        </Typography>
                        <Typography variant="body2" color="text.secondary">
                          Effective Date: {legalDocument.legalDocument.effectiveDate}
                        </Typography>
                        <Typography variant="body2" color="text.secondary">
                          Expiration Date: {legalDocument.legalDocument.expirationDate}
                        </Typography>
                        
                        <Divider sx={{ my: 2 }} />
                        
                        <Typography variant="subtitle2" gutterBottom>
                          Parties:
                        </Typography>
                        <List dense>
                          <ListItem>
                            <ListItemText
                              primary="Data Provider (TDP)"
                              secondary={legalDocument.legalDocument.parties.dataProvider.name}
                            />
                          </ListItem>
                          <ListItem>
                            <ListItemText
                              primary="Model Trainer (TDC)"
                              secondary={legalDocument.legalDocument.parties.modelTrainer.name}
                            />
                          </ListItem>
                        </List>
                        
                        <Divider sx={{ my: 2 }} />
                        
                        <Typography variant="subtitle2" gutterBottom>
                          Cryptographic Binding:
                        </Typography>
                        <Typography variant="body2" color="text.secondary" sx={{ fontFamily: 'monospace', fontSize: '0.8rem' }}>
                          Hash: {legalDocument.metadata.legalDocumentHash}
                        </Typography>
                        <Typography variant="body2" color="text.secondary" sx={{ fontFamily: 'monospace', fontSize: '0.8rem' }}>
                          Signature: {legalDocument.metadata.ricardianSignature}
                        </Typography>
                      </Box>
                    ) : (
                      <Box sx={{ textAlign: 'center', py: 3 }}>
                        <Typography variant="body2" color="text.secondary">
                          Click "Next" to generate preview
                        </Typography>
                      </Box>
                    )}
                  </CardContent>
                </Card>
              </Grid>

              <Grid item xs={12} md={6}>
                <Card>
                  <CardContent>
                    <Typography variant="h6" gutterBottom>
                      <CodeIcon sx={{ mr: 1 }} />
                      Smart Contract Preview
                    </Typography>
                    
                    {isGeneratingPreview ? (
                      <Box sx={{ textAlign: 'center', py: 3 }}>
                        <CircularProgress size={40} sx={{ mb: 2 }} />
                        <Typography variant="body2" color="text.secondary">
                          Deploying smart contract...
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                          Creating blockchain transaction and contract binding
                        </Typography>
                      </Box>
                    ) : smartContractData ? (
                      <Box>
                        <Typography variant="subtitle1" gutterBottom>
                          Contract Address: {smartContractData.address}
                        </Typography>
                        <Typography variant="body2" color="text.secondary">
                          Network: {smartContractData.network}
                        </Typography>
                        <Typography variant="body2" color="text.secondary">
                          Contract ID: {smartContractData.contractId}
                        </Typography>
                        
                        <Divider sx={{ my: 2 }} />
                        
                        <Typography variant="subtitle2" gutterBottom>
                          Features:
                        </Typography>
                        <List dense>
                          <ListItem>
                            <ListItemIcon>
                              <VerifiedIcon color="primary" />
                            </ListItemIcon>
                            <ListItemText primary="Automated execution" />
                          </ListItem>
                          <ListItem>
                            <ListItemIcon>
                              <SecurityIcon color="primary" />
                            </ListItemIcon>
                            <ListItemText primary="Cryptographic binding" />
                          </ListItem>
                          <ListItem>
                            <ListItemIcon>
                              <CloudIcon color="primary" />
                            </ListItemIcon>
                            <ListItemText primary="Azure Confidential Computing" />
                          </ListItem>
                        </List>
                      </Box>
                    ) : (
                      <Box sx={{ textAlign: 'center', py: 3 }}>
                        <Typography variant="body2" color="text.secondary">
                          Click "Next" to generate preview
                        </Typography>
                      </Box>
                    )}
                  </CardContent>
                </Card>
              </Grid>
            </Grid>
            
            {/* Model Information */}
            {selectedAiModels && (
              <Grid container spacing={3} sx={{ mt: 2 }}>
                <Grid item xs={12}>
                  <Card>
                    <CardContent>
                      <Typography variant="h6" gutterBottom>
                        Selected AI Model
                      </Typography>
                      

                      
                      <Grid container spacing={2}>
                        {(() => {
                          // Convert selectedAiModels to number for comparison
                          const selectedModelId = parseInt(selectedAiModels, 10);
                          const model = aiModelsResponse?.models?.find(m => m.id === selectedModelId);

                          if (!selectedAiModels) {
                            return (
                              <Grid item xs={12}>
                                <Alert severity="info">
                                  <Typography variant="body2">
                                    No AI model selected. Please go back and select an AI model if needed.
                                  </Typography>
                                </Alert>
                              </Grid>
                            );
                          }

                          if (!model) {
                            return (
                              <Grid item xs={12}>
                                <Alert severity="warning">
                                  <Typography variant="body2">
                                    No AI model found with ID: {selectedAiModels}
                                  </Typography>
                                  <Typography variant="caption" color="textSecondary">
                                    Available models: {aiModelsResponse?.models?.map(m => `${m.name} (ID: ${m.id})`).join(', ') || 'None'}
                                  </Typography>
                                </Alert>
                              </Grid>
                            );
                          }

                          return (
                            <Grid item xs={12} md={6} key={selectedAiModels}>
                              <Card variant="outlined">
                                <CardContent>
                                  <Typography variant="h6" gutterBottom>
                                    {model.name}
                                  </Typography>
                                  <Typography variant="body2" color="textSecondary" paragraph>
                                    {model.description}
                                  </Typography>
                                  <Grid container spacing={1}>
                                    <Grid item xs={6}>
                                      <Typography variant="caption" color="textSecondary">
                                        Type
                                      </Typography>
                                      <Typography variant="body2">
                                        {model.type}
                                      </Typography>
                                    </Grid>
                                    <Grid item xs={6}>
                                      <Typography variant="caption" color="textSecondary">
                                        Architecture
                                      </Typography>
                                      <Typography variant="body2">
                                        {model.architecture}
                                      </Typography>
                                    </Grid>
                                    <Grid item xs={6}>
                                      <Typography variant="caption" color="textSecondary">
                                        Parameters
                                      </Typography>
                                      <Typography variant="body2">
                                        {model.parameters}
                                      </Typography>
                                    </Grid>
                                    <Grid item xs={6}>
                                      <Typography variant="caption" color="textSecondary">
                                        Framework
                                      </Typography>
                                      <Typography variant="body2">
                                        {model.framework}
                                      </Typography>
                                    </Grid>
                                    <Grid item xs={6}>
                                      <Typography variant="caption" color="textSecondary">
                                        Privacy Technique
                                      </Typography>
                                      <Typography variant="body2">
                                        {model.privacyTechnique}
                                      </Typography>
                                    </Grid>
                                    <Grid item xs={6}>
                                      <Typography variant="caption" color="textSecondary">
                                        Max Epochs
                                      </Typography>
                                      <Typography variant="body2">
                                        {model.maxEpochs}
                                      </Typography>
                                    </Grid>
                                    <Grid item xs={6}>
                                      <Typography variant="caption" color="textSecondary">
                                        Batch Size
                                      </Typography>
                                      <Typography variant="body2">
                                        {model.batchSize}
                                      </Typography>
                                    </Grid>
                                    <Grid item xs={6}>
                                      <Typography variant="caption" color="textSecondary">
                                        Learning Rate
                                      </Typography>
                                      <Typography variant="body2">
                                        {model.learningRate}
                                      </Typography>
                                    </Grid>
                                  </Grid>
                                  {model.validationMetrics && model.validationMetrics.length > 0 && (
                                    <Box sx={{ mt: 2 }}>
                                      <Typography variant="caption" color="textSecondary">
                                        Validation Metrics
                                      </Typography>
                                      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, mt: 0.5 }}>
                                        {model.validationMetrics.map((metric, index) => (
                                          <Chip
                                            key={index}
                                            label={metric}
                                            size="small"
                                            variant="outlined"
                                          />
                                        ))}
                                      </Box>
                                    </Box>
                                  )}
                                </CardContent>
                              </Card>
                            </Grid>
                          );
                        })()}
                      </Grid>
                    </CardContent>
                  </Card>
                </Grid>
              </Grid>
            )}
          </Box>
        );

      case 4:
        return (
          <Box>
            <Typography variant="h6" gutterBottom>
              Create Contract
            </Typography>
            {contractCreationError && (
              <Alert severity="error" sx={{ mb: 2, whiteSpace: 'pre-line' }}>
                <Typography variant="subtitle2">Contract Creation Error</Typography>
                <Typography variant="body2">{contractCreationError}</Typography>
              </Alert>
            )}
            {createdContract ? (
              <Box>
                <Alert severity="success" sx={{ mb: 3 }}>
                  <Typography variant="subtitle2">✅ Contract Created Successfully!</Typography>
                  <Typography variant="body2">
                    Your contract has been created and deployed to the blockchain.
                  </Typography>
                </Alert>
                
                <Card sx={{ mb: 3 }}>
                  <CardContent>
                    <Typography variant="h6" gutterBottom>
                      📄 Contract Summary
                    </Typography>
                    <Grid container spacing={2}>
                      <Grid item xs={12} md={6}>
                        <Typography variant="subtitle2">Contract ID:</Typography>
                        <Typography variant="body2" gutterBottom sx={{ fontFamily: 'monospace' }}>
                          {createdContract.contract.contractId}
                        </Typography>
                        <Typography variant="subtitle2">Status:</Typography>
                        <Typography variant="body2" gutterBottom>
                          {createdContract.contract.status}
                        </Typography>
                        <Typography variant="subtitle2">Smart Contract Address:</Typography>
                        <Typography variant="body2" gutterBottom sx={{ fontFamily: 'monospace' }}>
                          {createdContract.smartContractData?.address}
                        </Typography>
                      </Grid>
                      <Grid item xs={12} md={6}>
                        <Typography variant="subtitle2">Legal Document Hash:</Typography>
                        <Typography variant="body2" gutterBottom sx={{ fontFamily: 'monospace', fontSize: '0.8rem' }}>
                          {createdContract.contract.legalDocumentHash}
                        </Typography>
                        <Typography variant="subtitle2">Contract Signature:</Typography>
                        <Typography variant="body2" gutterBottom sx={{ fontFamily: 'monospace', fontSize: '0.8rem' }}>
                          {createdContract.contract.ricardianSignature}
                        </Typography>
                      </Grid>
                    </Grid>
                    
                    <Box sx={{ mt: 3, display: 'flex', gap: 2, flexWrap: 'wrap' }}>
                      <Button
                        variant="contained"
                        color="primary"
                        onClick={saveContractLocally}
                        startIcon={<DescriptionIcon />}
                      >
                        Download Complete Contract
                      </Button>
                      <Button
                        variant="outlined"
                        color="primary"
                        onClick={saveLegalDocument}
                        startIcon={<DescriptionIcon />}
                      >
                        Download Legal Document
                      </Button>
                      <Button
                        variant="outlined"
                        onClick={() => navigate(`/contracts/${createdContract.contract.contractId}`)}
                        startIcon={<VerifiedIcon />}
                      >
                        View in Contracts
                      </Button>
                    </Box>
                  </CardContent>
                </Card>
                
                <Accordion>
                  <AccordionSummary expandIcon={<ExpandMoreIcon />}>
                    <Typography variant="h6">
                      📋 Complete Legal Document
                    </Typography>
                  </AccordionSummary>
                  <AccordionDetails>
                    <Box sx={{ maxHeight: '400px', overflow: 'auto' }}>
                      <pre style={{ 
                        fontFamily: 'monospace', 
                        fontSize: '0.8rem', 
                        backgroundColor: '#f5f5f5', 
                        padding: '16px',
                        borderRadius: '4px',
                        whiteSpace: 'pre-wrap'
                      }}>
                        {JSON.stringify(createdContract.legalDocument, null, 2)}
                      </pre>
                    </Box>
                  </AccordionDetails>
                </Accordion>
                
                <Accordion>
                  <AccordionSummary expandIcon={<ExpandMoreIcon />}>
                    <Typography variant="h6">
                      ⚡ Smart Contract Data
                    </Typography>
                  </AccordionSummary>
                  <AccordionDetails>
                    <Box sx={{ maxHeight: '400px', overflow: 'auto' }}>
                      <pre style={{ 
                        fontFamily: 'monospace', 
                        fontSize: '0.8rem', 
                        backgroundColor: '#f5f5f5', 
                        padding: '16px',
                        borderRadius: '4px',
                        whiteSpace: 'pre-wrap'
                      }}>
                        {JSON.stringify(createdContract.smartContractData, null, 2)}
                      </pre>
                    </Box>
                  </AccordionDetails>
                </Accordion>
              </Box>
            ) : (
              <Alert severity="info" sx={{ mb: 3 }}>
                <Typography variant="body2">
                  This will create a contract that combines human-readable legal documents 
                  with machine-executable smart contracts. The contract will be cryptographically 
                  bound and deployed to the blockchain.
                </Typography>
              </Alert>
            )}
            
            <Grid container spacing={3} sx={{ mb: 3 }}>
              <Grid item xs={12} md={6}>
                <Card>
                  <CardContent>
                    <Typography variant="h6" gutterBottom>
                      <DescriptionIcon sx={{ mr: 1 }} />
                      Legal Document Preview
                    </Typography>
                    {legalDocument ? (
                      <Box>
                        <Typography variant="subtitle1" gutterBottom>
                          Contract ID: {legalDocument.metadata.contractId}
                        </Typography>
                        <Typography variant="body2" color="text.secondary">
                          Effective Date: {legalDocument.legalDocument.effectiveDate}
                        </Typography>
                        <Typography variant="body2" color="text.secondary">
                          Expiration Date: {legalDocument.legalDocument.expirationDate}
                        </Typography>
                        <Divider sx={{ my: 2 }} />
                        <Typography variant="subtitle2" gutterBottom>
                          Parties:
                        </Typography>
                        <List dense>
                          <ListItem>
                            <ListItemText
                              primary="Data Provider (TDP)"
                              secondary={legalDocument.legalDocument.parties.dataProvider.name}
                            />
                          </ListItem>
                          <ListItem>
                            <ListItemText
                              primary="Model Trainer (TDC)"
                              secondary={legalDocument.legalDocument.parties.modelTrainer.name}
                            />
                          </ListItem>
                        </List>
                        <Divider sx={{ my: 2 }} />
                        <Typography variant="subtitle2" gutterBottom>
                          Cryptographic Binding:
                        </Typography>
                        <Typography variant="body2" color="text.secondary" sx={{ fontFamily: 'monospace', fontSize: '0.8rem' }}>
                          Hash: {legalDocument.metadata.legalDocumentHash}
                        </Typography>
                        <Typography variant="body2" color="text.secondary" sx={{ fontFamily: 'monospace', fontSize: '0.8rem' }}>
                          Signature: {legalDocument.metadata.ricardianSignature}
                        </Typography>
                      </Box>
                    ) : (
                      <Box sx={{ textAlign: 'center', py: 3 }}>
                        <Typography variant="body2" color="text.secondary">
                          No preview available. Go back and generate preview.
                        </Typography>
                      </Box>
                    )}
                  </CardContent>
                </Card>
              </Grid>
              <Grid item xs={12} md={6}>
                <Card>
                  <CardContent>
                    <Typography variant="h6" gutterBottom>
                      <CodeIcon sx={{ mr: 1 }} />
                      Smart Contract Preview
                    </Typography>
                    {smartContractData ? (
                      <Box>
                        <Typography variant="subtitle1" gutterBottom>
                          Contract Address: {smartContractData.address}
                        </Typography>
                        <Typography variant="body2" color="text.secondary">
                          Network: {smartContractData.network}
                        </Typography>
                        <Typography variant="body2" color="text.secondary">
                          Contract ID: {smartContractData.contractId}
                        </Typography>
                        <Divider sx={{ my: 2 }} />
                        <Typography variant="subtitle2" gutterBottom>
                          Features:
                        </Typography>
                        <List dense>
                          <ListItem>
                            <ListItemIcon>
                              <VerifiedIcon color="primary" />
                            </ListItemIcon>
                            <ListItemText primary="Automated execution" />
                          </ListItem>
                          <ListItem>
                            <ListItemIcon>
                              <SecurityIcon color="primary" />
                            </ListItemIcon>
                            <ListItemText primary="Cryptographic binding" />
                          </ListItem>
                          <ListItem>
                            <ListItemIcon>
                              <CloudIcon color="primary" />
                            </ListItemIcon>
                            <ListItemText primary="Azure Confidential Computing" />
                          </ListItem>
                        </List>
                      </Box>
                    ) : (
                      <Box sx={{ textAlign: 'center', py: 3 }}>
                        <Typography variant="body2" color="text.secondary">
                          No preview available. Go back and generate preview.
                        </Typography>
                      </Box>
                    )}
                  </CardContent>
                </Card>
              </Grid>
            </Grid>
            <Card>
              <CardContent>
                <Typography variant="h6" gutterBottom>
                  Contract Summary
                </Typography>
                <Grid container spacing={2}>
                  <Grid item xs={12} md={6}>
                    <Typography variant="subtitle2">Contract Type:</Typography>
                    <Typography variant="body2" gutterBottom>
                      Ricardian Contract
                    </Typography>
                    
                    <Typography variant="subtitle2">Dataset:</Typography>
                    <Typography variant="body2" gutterBottom>
                      {selectedDatasets.map(ds => ds.name).join(', ')}
                    </Typography>
                    
                    <Typography variant="subtitle2">AI Model:</Typography>
                    <Typography variant="body2" gutterBottom>
                      {selectedAiModels 
                        ? (() => {
                            const model = aiModelsResponse?.models?.find(m => m.id === selectedAiModels);
                            return model?.name || selectedAiModels;
                          })()
                        : 'None selected'
                      }
                    </Typography>
                    
                    <Typography variant="subtitle2">Price:</Typography>
                    <Typography variant="body2" gutterBottom>
                      ${contractData.price} USD
                    </Typography>
                  </Grid>
                  
                  <Grid item xs={12} md={6}>
                    <Typography variant="subtitle2">Duration:</Typography>
                    <Typography variant="body2" gutterBottom>
                      {contractData.duration} days
                    </Typography>
                    
                    <Typography variant="subtitle2">TSP:</Typography>
                    <Typography variant="body2" gutterBottom>
                      {selectedTsp ? tspUsers.find(c => c.id === parseInt(selectedTsp))?.name : 'None selected'}
                    </Typography>
                    
                    <Typography variant="subtitle2">Environment:</Typography>
                    <Typography variant="body2" gutterBottom>
                      {environmentSpecs.infrastructure.computeType}
                    </Typography>

                    <Typography variant="subtitle2">GPU:</Typography>
                    <Typography variant="body2" gutterBottom>
                      {environmentSpecs.compute?.gpuCount > 0
                        ? `${environmentSpecs.compute.gpuCount} x ${environmentSpecs.compute.gpuType}${environmentSpecs.compute.confidentialGpu ? ', confidential node' : ''}`
                        : 'None'}
                    </Typography>
                    
                    <Typography variant="subtitle2">KMS Provider:</Typography>
                    <Typography variant="body2" gutterBottom>
                      {environmentSpecs.kms.provider}
                    </Typography>
                  </Grid>
                </Grid>
                
                <Box sx={{ mt: 3 }}>
                  {!createdContract ? (
                    null
                  ) : (
                    <Alert severity="success" sx={{ mb: 2 }}>
                      Contract created successfully! You can now download the contract documents.
                    </Alert>
                  )}
                </Box>
              </CardContent>
            </Card>
          </Box>
        );

      default:
        return null;
    }
  };

  return (
    <Box sx={{ p: 3 }}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, mb: 2 }}>
        <Typography variant="h4" gutterBottom>
          Create Contract
        </Typography>
        <Chip 
          label="SCITT CCF" 
          color="primary" 
          variant="outlined"
          icon={<VerifiedIcon />}
          size="small"
        />
      </Box>
      
      <Typography variant="body1" color="text.secondary" sx={{ mb: 3 }}>
        Create a contract with SCITT CCF integration for enhanced provenance tracking and blockchain transparency.
      </Typography>

      <Stepper activeStep={activeStep} sx={{ mb: 4 }}>
        {steps.map((label) => (
          <Step key={label}>
            <StepLabel>{label}</StepLabel>
          </Step>
        ))}
      </Stepper>

      <Box sx={{ mt: 4 }}>
        {renderStepContent(activeStep)}
      </Box>

      <Box sx={{ display: 'flex', justifyContent: 'space-between', mt: 4 }}>
        <Button
          disabled={activeStep === 0}
          onClick={handleBack}
        >
          Back
        </Button>
        
        <Box>
          {activeStep === steps.length - 1 && !createdContract ? (
            <Button
              variant="contained"
              onClick={handleCreateContract}
              disabled={createRicardianContractMutation.isLoading}
            >
              {createRicardianContractMutation.isLoading
                ? (scittAvailable ? 'Creating SCITT CCF Contract...' : 'Creating Contract...')
                : (scittAvailable ? 'Create SCITT CCF Contract' : 'Create Contract')}
            </Button>
          ) : activeStep < steps.length - 1 ? (
            <Button
              variant="contained"
              onClick={handleNext}
              disabled={isGeneratingPreview}
              startIcon={isGeneratingPreview ? <CircularProgress size={20} /> : null}
            >
              {isGeneratingPreview ? 'Generating Preview...' : 'Next'}
            </Button>
          ) : null}
        </Box>
      </Box>
    </Box>
  );
}

// Add a simple error boundary wrapper for the component
function ErrorBoundary({ children }) {
  const [error, setError] = useState(null);
  if (error) {
    return (
      <Box sx={{ p: 3 }}>
        <Typography variant="h5" color="error" gutterBottom>
          Something went wrong.
        </Typography>
        <Typography variant="body1" color="text.secondary">
          {error.message}
        </Typography>
      </Box>
    );
  }
  return (
    <React.Suspense fallback={<div>Loading...</div>}>
      {React.cloneElement(children, { onError: setError })}
    </React.Suspense>
  );
}

// Wrap the main export with the error boundary
export default function WrappedCreateRicardianContract(props) {
  return (
    <ErrorBoundary>
      <CreateRicardianContract {...props} />
    </ErrorBoundary>
  );
} 