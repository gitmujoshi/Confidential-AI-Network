import React from 'react';
import { Chip } from '@mui/material';
import { CheckCircle, Pending, Error as ErrorIcon, AttachMoney, Payment } from '@mui/icons-material';
import { format } from 'date-fns';

export const StatusChip = ({ status }) => {
  const getStatusColor = (s) => {
    switch (s) {
      case 'ACTIVE':
        return 'success';
      case 'PENDING_TDP_APPROVAL':
      case 'PENDING_TSP_APPROVAL':
        return 'warning';
      case 'COMPLETED':
        return 'info';
      case 'CANCELLED':
      case 'REVOKED':
      case 'TERMINATED':
      case 'REJECTED':
      case 'FAILED':
        return 'error';
      default:
        return 'default';
    }
  };

  const getStatusIcon = (s) => {
    switch (s) {
      case 'ACTIVE':
      case 'COMPLETED':
        return <CheckCircle fontSize="small" />;
      case 'PENDING_TDP_APPROVAL':
      case 'PENDING_TSP_APPROVAL':
        return <Pending fontSize="small" />;
      case 'CANCELLED':
      case 'REVOKED':
      case 'TERMINATED':
      case 'REJECTED':
      case 'FAILED':
        return <ErrorIcon fontSize="small" />;
      default:
        return null;
    }
  };

  return (
    <Chip
      label={status.replace(/_/g, ' ')}
      color={getStatusColor(status)}
      size="medium"
      icon={getStatusIcon(status)}
    />
  );
};

export const TDPStatusChip = ({ signed, signedAt }) => {
  if (signed) {
    return (
      <Chip
        label={`Signed ${format(new Date(signedAt), 'MMM dd, yyyy')}`}
        color="success"
        size="small"
        icon={<CheckCircle fontSize="small" />}
      />
    );
  }
  return (
    <Chip label="Pending" color="warning" size="small" icon={<Pending fontSize="small" />} />
  );
};

export const PaymentStatusChip = ({ paid, paidAt, amount }) => {
  if (paid) {
    return (
      <Chip
        label={`Paid $${amount} ${format(new Date(paidAt), 'MMM dd, yyyy')}`}
        color="success"
        size="small"
        icon={<AttachMoney fontSize="small" />}
      />
    );
  }
  return (
    <Chip
      label={`Pending $${amount}`}
      color="warning"
      size="small"
      icon={<Payment fontSize="small" />}
    />
  );
};
