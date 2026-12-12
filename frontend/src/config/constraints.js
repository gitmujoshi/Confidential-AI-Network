/**
 * Centralized Constraints Configuration
 * 
 * This file exports all constraint configurations for the Contract Management System
 * including datasets, contracts, TSP, and TDC attributes.
 */

// Dataset constraints
export * from './datasetConstraints';

// Contract constraints
export * from './contractConstraints';

// TSP constraints
export * from './tspConstraints';

// TDC constraints
export * from './tdcConstraints';

// Common constraint utilities
export const CONSTRAINT_UTILS = {
  // Get all available constraint categories
  getConstraintCategories: () => [
    'datasets',
    'contracts', 
    'tsp',
    'tdc'
  ],
  
  // Get constraint info by category and field
  getConstraintInfo: (category, _field) => {
    const constraints = {
      datasets: () => import('./datasetConstraints'),
      contracts: () => import('./contractConstraints'),
      tsp: () => import('./tspConstraints'),
      tdc: () => import('./tdcConstraints')
    };
    
    return constraints[category]?.() || null;
  },
  
  // Validate value against constraint
  validateValue: (_category, _field, _value) => {
    // Implementation would validate value against specific constraints
    return { valid: true, message: '' };
  },
  
  // Get recommended values based on context
  getRecommendedValues: (_category, _field, _context = {}) => {
    // Implementation would return recommended values based on context
    return [];
  }
};

// Export default constraint configuration
const constraintsConfig = {
  datasets: () => import('./datasetConstraints'),
  contracts: () => import('./contractConstraints'),
  tsp: () => import('./tspConstraints'),
  tdc: () => import('./tdcConstraints')
};

export default constraintsConfig;
