import api from '../api/axios';
import { reverseGeocode } from './locationResolver';

// IdenteefiV2 stores at most 200 UTF-8 bytes per event. Keep the source and
// coordinates first so truncating a long address cannot remove that context.
export function toChainLocation(record) {
    const source = record.source;
    let prefix = source === 'device' ? 'Device' : source === 'profile' ? 'Profile address' : source === 'manual' ? 'Entered address' : 'Location unavailable';
    if (source === 'device') {
        prefix += ` ${record.latitude.toFixed(5)},${record.longitude.toFixed(5)}`;
        if (Number.isFinite(record.accuracyMeters)) prefix += ` +/-${Math.ceil(record.accuracyMeters)}m`;
    }
    const text = `[${prefix}] ${record.address || ''}`.trim();
    const encoder = new TextEncoder();
    let result = '';
    for (const char of text) {
        if (encoder.encode(result + char).length > 200) break;
        result += char;
    }
    return result.trim();
}

async function deviceLocation() {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return null;
    const position = await new Promise(resolve => {
        const timer = setTimeout(() => resolve(null), 5500);
        const finish = value => { clearTimeout(timer); resolve(value); };
        try {
            navigator.geolocation.getCurrentPosition(finish, () => finish(null), {
                enableHighAccuracy: true, timeout: 5000, maximumAge: 0,
            });
        } catch { finish(null); }
    });
    if (!position) return null;
    const { latitude, longitude, accuracy } = position.coords;
    if (!Number.isFinite(latitude) || !Number.isFinite(longitude) ||
        Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
    const address = await reverseGeocode(latitude, longitude);
    return {
        address, latitude, longitude,
        accuracyMeters: Number.isFinite(accuracy) && accuracy >= 0 ? accuracy : undefined,
        source: 'device', capturedAt: new Date(position.timestamp || Date.now()).toISOString(),
    };
}

// Capture afresh at submission, once for a batch. Do not use an IP estimate as
// the shop address. Profile fallback is explicitly labelled, never called GPS.
export async function captureBusinessLocation(username, { manualAddress } = {}) {
    if (manualAddress?.trim()) {
        const record = { address: manualAddress.trim(), source: 'manual', capturedAt: new Date().toISOString() };
        return { ...record, chainLocation: toChainLocation(record), notice: 'Entered address; not device-verified.' };
    }
    const profile = username
        ? api.get(`/profile/${encodeURIComponent(username)}`, { timeout: 3000 })
            .then(res => res.data?.[0]?.location).catch(() => '')
        : Promise.resolve('');
    const [device, profileAddress] = await Promise.all([deviceLocation(), profile]);
    const address = typeof profileAddress === 'string' ? profileAddress.trim() : '';
    const record = device || {
        address, source: address ? 'profile' : 'unavailable', capturedAt: new Date().toISOString(),
    };
    return {
        ...record,
        chainLocation: toChainLocation(record),
        notice: device ? 'Device-reported location. Accuracy varies; this may describe an area, not a shop.'
            : address ? 'Using the registered profile address; device location was unavailable.'
            : 'Location unavailable. You can enter an address, or continue with location marked unavailable.',
    };
}
