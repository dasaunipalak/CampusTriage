const MESSAGES = {
  configuration: ['Gemini configuration is incomplete.', 'Set the server GEMINI_API_KEY and supported free-tier GEMINI_MODEL; confirm the project has billing disabled.'],
  authentication: ['Gemini rejected the API key or project permissions.', 'Check the key locally and its Gemini API restrictions.'],
  model: ['The configured Gemini model is unavailable.', 'Check the supported free-tier model and project availability.'],
  rate_limit: ['Gemini free-tier quota is exhausted or rate-limited.', 'Wait for free-tier quota to reset. Do not enable paid billing.'],
  quota_budget: ['The application Gemini request budget is temporarily exhausted.', 'Your complaint is saved for non-AI review. Retry after the request budget resets.'],
  request: ['Gemini rejected the structured analysis request.', 'Check model support and request configuration.'],
  provider: ['Gemini could not complete the request.', 'Review manually or retry when the service recovers.'],
  timeout: ['Gemini analysis timed out.', 'Your complaint is saved; retry analysis later.'],
  network: ['The backend could not reach Gemini.', 'Check server networking and retry analysis.'],
  incomplete: ['Gemini returned incomplete analysis.', 'Review manually or retry analysis.'],
  refusal: ['Gemini declined the analysis request.', 'Review the complaint manually.'],
  invalid_output: ['Gemini returned invalid fields or ungrounded evidence.', 'Non-AI fallback remains active. Review manually or retry.'],
  unexpected: ['Gemini analysis failed unexpectedly.', 'Review server configuration and retry analysis.'],
};
class AnalysisError extends Error {
  constructor(code, metadata = {}) {
    const [message, remediation] = MESSAGES[code] || MESSAGES.unexpected;
    super(message);
    this.detail = { provider: 'gemini', code: MESSAGES[code] ? code : 'unexpected', message, remediation,
      httpStatus: Number.isInteger(metadata.httpStatus) ? metadata.httpStatus : null };
  }
}
function safeAnalysisError(error) {
  return error instanceof AnalysisError ? { ...error.detail } : new AnalysisError('unexpected').detail;
}
module.exports = { AnalysisError, safeAnalysisError };
