import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import api from '../api/axios';
import { captureBusinessLocation, toChainLocation } from './transactionLocation';

vi.mock('../api/axios', () => ({ default: { get: vi.fn() } }));
const position = (latitude = 0) => ({ coords: { latitude, longitude: 0, accuracy: 12 }, timestamp: 1700000000000 });
let gps;
beforeEach(() => {
    gps = vi.fn(success => success(position()));
    vi.stubGlobal('navigator', { geolocation: { getCurrentPosition: gps } });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: true, json: async () => ({ locality: 'Ikeja', city: 'Lagos', countryName: 'Nigeria' }) }));
    api.get.mockResolvedValue({ data: [{ location: 'Registered office' }] });
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.clearAllMocks(); vi.useRealTimers(); });

describe('business transaction location', () => {
    it('uses device coordinates including zero, with source and accuracy retained on chain', async () => {
        const result = await captureBusinessLocation('retailer');
        expect(result).toMatchObject({ source: 'device', latitude: 0, longitude: 0, accuracyMeters: 12 });
        expect(result.chainLocation).toContain('[Device 0.00000,0.00000 +/-12m]');
        expect(result.chainLocation).toContain('Ikeja');
        expect(gps.mock.calls[0][2].maximumAge).toBe(0);
    });
    it('labels the profile fallback after permission denial, without an IP lookup', async () => {
        gps.mockImplementation((_success, error) => error({ code: 1 }));
        const result = await captureBusinessLocation('retailer');
        expect(result.chainLocation).toBe('[Profile address] Registered office');
        expect(result.latitude).toBeUndefined();
        expect(fetch).not.toHaveBeenCalled();
    });
    it('records unavailable instead of inventing a shop when all sources fail', async () => {
        gps.mockImplementation((_success, error) => error({ code: 2 }));
        api.get.mockRejectedValue(new Error('offline'));
        expect((await captureBusinessLocation('retailer')).chainLocation).toBe('[Location unavailable]');
    });
    it('preserves an entered address without asynchronously replacing it', async () => {
        const result = await captureBusinessLocation('retailer', { manualAddress: ' Actual receiving depot ' });
        expect(result.chainLocation).toBe('[Entered address] Actual receiving depot');
        expect(gps).not.toHaveBeenCalled();
        expect(api.get).not.toHaveBeenCalled();
    });
    it('times out an unanswered permission request and ignores its late callback', async () => {
        vi.useFakeTimers();
        let lateSuccess;
        gps.mockImplementation(success => { lateSuccess = success; });
        const pending = captureBusinessLocation('retailer');
        await vi.advanceTimersByTimeAsync(5501);
        const result = await pending;
        lateSuccess(position(10));
        expect(result.source).toBe('profile');
        expect(fetch).not.toHaveBeenCalled();
    });
    it('retains coordinates when reverse geocoding times out', async () => {
        vi.useFakeTimers();
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        fetch.mockImplementation((_url, { signal }) => new Promise((_resolve, reject) => {
            signal.addEventListener('abort', () => reject(new Error('timeout')));
        }));
        const pending = captureBusinessLocation('retailer');
        await vi.advanceTimersByTimeAsync(2501);
        const result = await pending;
        expect(result.source).toBe('device');
        expect(result.chainLocation).toContain('0.00000,0.00000');
    });
    it('refreshes the measurement on a later operation instead of reusing mount-time location', async () => {
        expect((await captureBusinessLocation('retailer')).latitude).toBe(0);
        gps.mockImplementation(success => success(position(7)));
        expect((await captureBusinessLocation('retailer')).latitude).toBe(7);
    });
    it('respects the 200-byte contract limit without cutting a Unicode character or removing source', () => {
        const result = toChainLocation({ source: 'profile', address: '商店🏪'.repeat(80) });
        expect(new TextEncoder().encode(result).length).toBeLessThanOrEqual(200);
        expect(result.startsWith('[Profile address]')).toBe(true);
        expect(new TextDecoder().decode(new TextEncoder().encode(result))).toBe(result);
    });
});
