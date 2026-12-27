'use client';
import { useEffect, useState } from 'react';
import Image from 'next/image';
import { api, errorText } from '../_lib/api';
import { Notice } from './ui';

interface Weather { location: string | null; observedAt: string; temperatureC: number; feelsLikeC: number; humidity: number; condition: string; description: string; icon: string; windSpeedMs: number | null; }

export function WeatherPanel({ latitude, longitude }: { latitude: number; longitude: number }) {
  const [weather, setWeather] = useState<Weather | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let live = true;
    api<{ weather: Weather }>(`/api/admin/weather?lat=${encodeURIComponent(latitude)}&lon=${encodeURIComponent(longitude)}`)
      .then((r) => { if (live) setWeather(r.weather); })
      .catch((e) => { if (live) setError(errorText(e)); });
    return () => { live = false; };
  }, [latitude, longitude]);
  if (error) return <Notice kind="warn">Weather unavailable: {error}</Notice>;
  if (!weather) return <p className="muted small">Loading current weather...</p>;
  return <div className="weather-panel" aria-label="Current weather">
    <div className="row between"><b>Current weather{weather.location ? ` · ${weather.location}` : ''}</b><span className="muted small">{new Date(weather.observedAt).toLocaleString()}</span></div>
    <div className="row weather-summary"><Image src={`https://openweathermap.org/img/wn/${weather.icon}@2x.png`} alt="" width={50} height={50} unoptimized /><strong>{Math.round(weather.temperatureC)}°C</strong><span>{weather.description}</span></div>
    <p className="muted small">Feels like {Math.round(weather.feelsLikeC)}°C · Humidity {weather.humidity}%{weather.windSpeedMs === null ? '' : ` · Wind ${weather.windSpeedMs} m/s`}</p>
    <span className="muted small">Source: OpenWeather</span>
  </div>;
}
