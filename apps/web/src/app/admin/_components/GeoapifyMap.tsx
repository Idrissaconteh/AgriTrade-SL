'use client';

import { useEffect, useState } from 'react';
import Image from 'next/image';

export interface GeoapifyPoint { latitude: number; longitude: number; label?: string | null }

export function GeoapifyMap({ point, height = 320 }: { point: GeoapifyPoint; height?: number }) {
  const [src, setSrc] = useState<string | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    let objectUrl = '';
    fetch(`/api/admin/maps/static?lat=${encodeURIComponent(point.latitude)}&lon=${encodeURIComponent(point.longitude)}&label=${encodeURIComponent(point.label ?? 'Vendor location')}`, { signal: controller.signal })
      .then(async (response) => { if (!response.ok) throw new Error(await response.text() || 'Geoapify map request failed.'); return response.blob(); })
      .then((blob) => { objectUrl = URL.createObjectURL(blob); setSrc(objectUrl); })
      .catch((reason: unknown) => { if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : 'Geoapify map is unavailable.'); });
    return () => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); };
  }, [point.latitude, point.longitude, point.label]);
  if (error) return <div className="osm-map" style={{ height }} role="img" aria-label="Map unavailable"><p className="muted">{error}</p></div>;
  return <div className="osm-map" style={{ height }}>{src ? <Image src={src} alt={point.label ? `Map showing ${point.label}` : 'Geoapify map location'} fill unoptimized sizes="100vw" style={{ objectFit: 'cover' }} /> : <p className="muted">Loading map...</p>}<div className="osm-credit">Powered by Geoapify · © OpenStreetMap contributors</div></div>;
}
