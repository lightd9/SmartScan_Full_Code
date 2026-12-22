export const SCAN_RISK_CHECK_UNAVAILABLE = 'scan_risk_check_unavailable';

const SCAN_WARNING_MESSAGES = {
  invalid_identifier: 'The scanned identifier or contract does not match a registered SmartScan product.',
  suspicious_location: 'This code was recently scanned from locations more than 100 km apart. Browser-reported locations are unverified; confirm the product with its manufacturer.',
  unusual_frequency: 'This code has had unusually frequent scans in the last 10 minutes. A copied or shared QR code is possible.',
  conflicting_product_state: 'The blockchain history contains conflicting supply-chain events. Do not rely on this product until it is investigated.',
  [SCAN_RISK_CHECK_UNAVAILABLE]: 'Scan anomaly checks could not be completed. The blockchain record was checked, but suspicious-scan history is unknown.',
};

export async function submitScanEvent(api, payload) {
  try {
    const response = await api.post('/scan-events', payload);
    if (response?.status !== 201 || !Array.isArray(response.data?.flags)) {
      return [SCAN_RISK_CHECK_UNAVAILABLE];
    }
    return response.data.flags.filter((flag) => typeof flag === 'string');
  } catch (_error) {
    return [SCAN_RISK_CHECK_UNAVAILABLE];
  }
}

export function formatScanWarning(warning) {
  return SCAN_WARNING_MESSAGES[warning] || String(warning).replace(/_/g, ' ');
}

export async function submitScanAssessment(api, payload) {
  try {
    const response = await api.post('/v1/assessments', { ...payload, eventId: payload.eventId || crypto.randomUUID() }, { timeout: 12000 });
    if (![200, 201].includes(response?.status) || response.data?.assessment?.policyVersion !== 'v2-evidence-1'
      || !Array.isArray(response.data.assessment.findings) || !Array.isArray(response.data.flags)
      || response.data.product?.serialNumber !== payload.serialNumber
      || response.data.product?.contractAddress?.toLowerCase() !== payload.contractAddress?.toLowerCase()
      || (payload.chainId != null && String(response.data.product?.chainId) !== String(payload.chainId))) throw new Error('Invalid assessment');
    return { warnings: response.data.flags, assessment: response.data.assessment };
  } catch {
    return { warnings: [SCAN_RISK_CHECK_UNAVAILABLE], assessment: null };
  }
}

export async function readAssessment(api, serialNumber, expected = {}) {
  try {
    const response = await api.get(`/v1/assessments/${encodeURIComponent(serialNumber)}`, { timeout: 12000 });
    const assessment = response.data?.assessment;
    return response.status === 200 && assessment?.policyVersion === 'v2-evidence-1'
      && assessment.subject?.serialNumber === serialNumber && Array.isArray(assessment.findings)
      && (!expected.contractAddress || response.data.product?.contractAddress?.toLowerCase() === expected.contractAddress.toLowerCase())
      && (expected.chainId == null || String(response.data.product?.chainId) === String(expected.chainId)) ? assessment : null;
  } catch { return null; }
}
