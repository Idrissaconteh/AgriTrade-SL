'use client';

export interface OSMPoint { latitude: number; longitude: number; label?: string | null }

/** Interactive OpenStreetMap embed. Users can pan and zoom without leaving the portal. */
export function OSMMap({ point, height = 320 }: { point: OSMPoint; height?: number }) {
  const delta = 0.025;
  const bbox = `${point.longitude - delta},${point.latitude - delta},${point.longitude + delta},${point.latitude + delta}`;
  const src = `https://www.openstreetmap.org/export/embed.html?bbox=${encodeURIComponent(bbox)}&layer=mapnik&marker=${point.latitude},${point.longitude}`;
  return <div className="osm-map interactive-map" style={{ height }}>
    <iframe title={point.label ? `Interactive map showing ${point.label}` : 'Interactive OpenStreetMap location'} src={src} loading="lazy" />
    <div className="map-helper">Drag to pan · +/− to zoom</div>
    <div className="osm-credit">OpenStreetMap contributors</div>
  </div>;
}
