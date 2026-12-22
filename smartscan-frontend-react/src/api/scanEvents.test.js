import { formatScanWarning, SCAN_RISK_CHECK_UNAVAILABLE, submitScanEvent, submitScanAssessment, readAssessment } from './scanEvents';

describe('scan risk reporting', () => {
  it('uses versioned backend findings and accepts an idempotent replay response', async () => {
    const payload = { serialNumber: 'SS-test', contractAddress: '0xabc', eventId: 'existing-event' };
    const assessment = { policyVersion: 'v2-evidence-1', findings: [{ code: 'packing_unknown', state: 'unknown' }] };
    const api = { post: vi.fn().mockResolvedValue({ status: 200, data: { assessment, flags: [], product: payload } }) };
    const result = await submitScanAssessment(api, payload);
    expect(result.assessment).toBe(assessment);
    expect(api.post).toHaveBeenCalledWith('/v1/assessments', payload, { timeout: 12000 });
  });
  it('does not resubmit a scan after an ambiguous timeout or trust a mismatched response', async () => {
    const api = { post: vi.fn().mockRejectedValue(new Error('timeout')) };
    expect((await submitScanAssessment(api, {})).warnings).toEqual([SCAN_RISK_CHECK_UNAVAILABLE]);
    expect(api.post).toHaveBeenCalledTimes(1);
    const mismatch = { get: vi.fn().mockResolvedValue({ status: 200, data: { assessment: { policyVersion: 'v2-evidence-1', subject: { serialNumber: 'other' }, findings: [] } } }) };
    expect(await readAssessment(mismatch, 'SS-test')).toBeNull();
  });
  it('rejects a backend assessment from a different configured chain', async () => {
    const assessment = { policyVersion: 'v2-evidence-1', subject: { serialNumber: 'SS-test' }, findings: [] };
    const data = { assessment, flags: [], product: { serialNumber: 'SS-test', contractAddress: '0xabc', chainId: '1' } };
    const api = { post: vi.fn().mockResolvedValue({ status: 201, data }), get: vi.fn().mockResolvedValue({ status: 200, data }) };
    expect((await submitScanAssessment(api, { serialNumber: 'SS-test', contractAddress: '0xabc', chainId: '11155111' })).assessment).toBeNull();
    expect(await readAssessment(api, 'SS-test', { contractAddress: '0xabc', chainId: '11155111' })).toBeNull();
  });
  it('returns server-verified scan flags', async () => {
    const api = { post: vi.fn().mockResolvedValue({ status: 201, data: { flags: ['unusual_frequency'] } }) };
    await expect(submitScanEvent(api, { serialNumber: 'SS-test' })).resolves.toEqual(['unusual_frequency']);
    expect(api.post).toHaveBeenCalledWith('/scan-events', { serialNumber: 'SS-test' });
  });

  it('warns instead of implying a clean result when anomaly checks fail or are malformed', async () => {
    await expect(submitScanEvent({ post: vi.fn().mockRejectedValue(new Error('API unavailable')) }, {}))
      .resolves.toEqual([SCAN_RISK_CHECK_UNAVAILABLE]);
    await expect(submitScanEvent({ post: vi.fn().mockResolvedValue({ status: 503, data: {} }) }, {}))
      .resolves.toEqual([SCAN_RISK_CHECK_UNAVAILABLE]);
    await expect(submitScanEvent({ post: vi.fn().mockResolvedValue({ status: 201, data: {} }) }, {}))
      .resolves.toEqual([SCAN_RISK_CHECK_UNAVAILABLE]);
  });

  it('explains anomaly flags and makes clear that scan location is unverified', () => {
    expect(formatScanWarning('suspicious_location')).toContain('unverified');
    expect(formatScanWarning('unusual_frequency')).toContain('copied or shared QR code');
    expect(formatScanWarning(SCAN_RISK_CHECK_UNAVAILABLE)).toContain('history is unknown');
  });
});
