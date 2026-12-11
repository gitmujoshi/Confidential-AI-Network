import React, { useState } from 'react';
import { Box, Chip, IconButton, Typography } from '@mui/material';
import {
  Error as ErrorIcon,
  Info,
  KeyboardArrowDown,
  KeyboardArrowRight,
} from '@mui/icons-material';

export const JsonTreeView = ({ data, label = 'root', level = 0 }) => {
  const [expanded, setExpanded] = useState(level < 2);

  const handleToggle = () => {
    setExpanded((prev) => !prev);
  };

  const getTypeIcon = (val) => {
    if (val === null || val === undefined) return <ErrorIcon fontSize="small" color="error" />;
    if (typeof val === 'string') return <Typography fontSize="small" color="primary">"</Typography>;
    if (typeof val === 'number') return <Typography fontSize="small" color="success.main">#</Typography>;
    if (typeof val === 'boolean') {
      return <Typography fontSize="small" color={val ? 'success.main' : 'error'}>⚡</Typography>;
    }
    if (Array.isArray(val)) return <Typography fontSize="small" color="info.main">[]</Typography>;
    if (typeof val === 'object') return <Typography fontSize="small" color="warning.main">{'{}'}</Typography>;
    return <Info fontSize="small" color="text.secondary" />;
  };

  const renderValue = (val) => {
    if (val === null || val === undefined) {
      return (
        <Typography variant="body2" color="error" fontFamily="monospace">
          {val === null ? 'null' : 'undefined'}
        </Typography>
      );
    }
    if (typeof val === 'string') {
      return (
        <Typography variant="body2" color="primary" fontFamily="monospace">
          "{val.length > 50 ? `${val.substring(0, 50)}...` : val}"
        </Typography>
      );
    }
    if (typeof val === 'number') {
      return (
        <Typography variant="body2" color="success.main" fontFamily="monospace">
          {val}
        </Typography>
      );
    }
    if (typeof val === 'boolean') {
      return (
        <Typography variant="body2" color={val ? 'success.main' : 'error'} fontFamily="monospace">
          {val.toString()}
        </Typography>
      );
    }
    if (Array.isArray(val)) {
      return (
        <Box display="flex" alignItems="center" gap={1}>
          <Typography variant="body2" color="info.main" fontFamily="monospace">
            Array({val.length})
          </Typography>
          {val.length > 0 && (
            <Chip label={`${val.length} items`} size="small" color="info" variant="outlined" />
          )}
        </Box>
      );
    }
    if (typeof val === 'object') {
      const keys = Object.keys(val);
      return (
        <Box display="flex" alignItems="center" gap={1}>
          <Typography variant="body2" color="warning.main" fontFamily="monospace">
            Object({keys.length})
          </Typography>
          {keys.length > 0 && (
            <Chip label={`${keys.length} keys`} size="small" color="warning" variant="outlined" />
          )}
        </Box>
      );
    }
    return null;
  };

  const renderChildren = (val) => {
    if (Array.isArray(val)) {
      return val.map((item, index) => (
        <Box key={`${label}-${index}`} sx={{ ml: 3, borderLeft: '1px solid #e0e0e0', pl: 2 }}>
          <JsonTreeView data={item} label={`[${index}]`} level={level + 1} />
        </Box>
      ));
    }
    if (typeof val === 'object' && val !== null) {
      return Object.keys(val).map((key) => (
        <Box key={`${label}-${key}`} sx={{ ml: 3, borderLeft: '1px solid #e0e0e0', pl: 2 }}>
          <JsonTreeView data={val[key]} label={key} level={level + 1} />
        </Box>
      ));
    }
    return null;
  };

  const hasChildren = (val) =>
    (Array.isArray(val) && val.length > 0) ||
    (typeof val === 'object' && val !== null && Object.keys(val).length > 0);

  return (
    <Box>
      <Box
        display="flex"
        alignItems="center"
        gap={1}
        sx={{
          cursor: hasChildren(data) ? 'pointer' : 'default',
          '&:hover': hasChildren(data) ? { backgroundColor: '#f5f5f5' } : {},
        }}
        onClick={hasChildren(data) ? handleToggle : undefined}
      >
        {hasChildren(data) && (
          <IconButton size="small" onClick={handleToggle}>
            {expanded ? <KeyboardArrowDown /> : <KeyboardArrowRight />}
          </IconButton>
        )}
        {getTypeIcon(data)}
        <Typography variant="body2" color="textSecondary" fontWeight="medium">
          {label}:
        </Typography>
        {renderValue(data)}
      </Box>

      {expanded && hasChildren(data) && <Box sx={{ mt: 1 }}>{renderChildren(data)}</Box>}
    </Box>
  );
};

export default JsonTreeView;
