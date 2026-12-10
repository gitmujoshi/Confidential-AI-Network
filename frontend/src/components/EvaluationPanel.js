import React from 'react';
import { Alert, Box, Chip, Grid, Paper, Typography } from '@mui/material';
import AssessmentIcon from '@mui/icons-material/Assessment';

function pct(value) {
  const n = Number(value);
  return Number.isFinite(n) ? `${(n * 100).toFixed(1)}%` : '—';
}

function shortHash(value) {
  return typeof value === 'string' && value.length > 16 ? `${value.slice(0, 16)}…` : value || '—';
}

/**
 * Evaluation of a finished training run: accuracy with its sample size and 95% Wilson
 * interval, and the run manifest hashes that bind the number to the artifact.
 * A simulated run has placeholder numbers and no manifest, so the panel says so.
 */
export default function EvaluationPanel({ results, simulation }) {
  if (!results || typeof results !== 'object') return null;
  const evaluation = results.evaluation;
  const manifest = results.runManifest;
  const simulated = Boolean(results.simulated || simulation);

  if (!evaluation && !simulated) return null;

  return (
    <Paper variant="outlined" sx={{ p: 2, mb: 2 }} data-testid="evaluation-panel">
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1.5 }}>
        <AssessmentIcon color="primary" fontSize="small" />
        <Typography variant="subtitle1" component="h3">
          Evaluation
        </Typography>
        {simulated && <Chip size="small" label="Simulated" variant="outlined" />}
      </Box>

      {simulated && (
        <Alert severity="warning" sx={{ mb: 1.5 }} data-testid="evaluation-simulated">
          Simulated run: no model was trained. Accuracy and loss are placeholders, and no run manifest
          exists.
        </Alert>
      )}

      {evaluation && !simulated && (
        <>
          <Grid container spacing={2}>
            <Grid item xs={6} sm={3}>
              <Typography variant="caption" color="text.secondary" display="block">
                Accuracy
              </Typography>
              <Typography variant="body1" fontWeight={600} data-testid="evaluation-accuracy">
                {pct(evaluation.value)}
              </Typography>
            </Grid>
            <Grid item xs={6} sm={3}>
              <Typography variant="caption" color="text.secondary" display="block">
                95% interval (Wilson)
              </Typography>
              <Typography variant="body1" data-testid="evaluation-ci">
                {pct(evaluation.ci95?.lower)} to {pct(evaluation.ci95?.upper)}
              </Typography>
            </Grid>
            <Grid item xs={6} sm={3}>
              <Typography variant="caption" color="text.secondary" display="block">
                Evaluation examples
              </Typography>
              <Typography variant="body1" data-testid="evaluation-n">
                {evaluation.n ?? '—'}
              </Typography>
            </Grid>
            <Grid item xs={6} sm={3}>
              <Typography variant="caption" color="text.secondary" display="block">
                Seed
              </Typography>
              <Typography variant="body1">{evaluation.splitSeed ?? '—'}</Typography>
            </Grid>
          </Grid>
          <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
            Split: {evaluation.split || '—'}. The interval is the sampling uncertainty of this accuracy on
            this evaluation set. It does not cover other seeds or other data.
          </Typography>
        </>
      )}

      {manifest && !simulated && (
        <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }} data-testid="run-manifest">
          Run manifest <code>{manifest.file}</code> sha256 <code title={manifest.sha256}>{shortHash(manifest.sha256)}</code>
          {' · '}model sha256 <code title={manifest.modelSha256}>{shortHash(manifest.modelSha256)}</code>
        </Typography>
      )}
    </Paper>
  );
}
