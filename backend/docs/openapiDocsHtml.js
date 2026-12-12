'use strict';

/**
 * Renders a self-contained, zero-build interactive OpenAPI 3.1 documentation page
 * backed by `/api/openapi.json`.
 *
 * @param {{ specUrl?: string, title?: string }} [options]
 * @returns {string}
 */
function renderApiDocsHtml(options = {}) {
  const specUrl = options.specUrl || '/api/openapi.json';
  const title = options.title || 'Confidential AI Network API Docs';
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${title}</title>
  <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5.17.14/swagger-ui.css" crossorigin="anonymous" />
  <style>
    body { margin: 0; background: #fafafa; font-family: system-ui, -apple-system, sans-serif; }
    .can-docs-banner {
      background: #0d1117; color: #f0f6fc; padding: 12px 24px;
      display: flex; align-items: center; justify-content: space-between;
      border-bottom: 1px solid #30363d; font-size: 14px;
    }
    .can-docs-banner a { color: #58a6ff; text-decoration: none; font-weight: 600; }
  </style>
</head>
<body>
  <div class="can-docs-banner">
    <span><strong>Confidential AI Network (CAN)</strong> — OpenAPI 3.1.0 Control Plane</span>
    <a href="${specUrl}">Download OpenAPI JSON</a>
  </div>
  <div id="swagger-ui"></div>
  <script src="https://unpkg.com/swagger-ui-dist@5.17.14/swagger-ui-bundle.js" crossorigin="anonymous"></script>
  <script>
    window.addEventListener('DOMContentLoaded', function () {
      if (window.SwaggerUIBundle) {
        window.SwaggerUIBundle({
          url: ${JSON.stringify(specUrl)},
          dom_id: '#swagger-ui',
          deepLinking: true,
          displayRequestDuration: true,
          persistAuthorization: true
        });
      }
    });
  </script>
</body>
</html>`;
}

module.exports = { renderApiDocsHtml };
