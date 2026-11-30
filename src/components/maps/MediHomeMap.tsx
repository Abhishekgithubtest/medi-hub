import React, { useEffect, useRef, useState } from 'react';
import {
  AdvancedMarker,
  APIProvider,
  InfoWindow,
  Map as GoogleMap,
  Pin,
  useMapsLibrary,
} from '@vis.gl/react-google-maps';
import { MapPin, Navigation, Search } from 'lucide-react';

const MAPS_API_KEY = import.meta.env.VITE_GOOGLE_MAPS_API_KEY || '';
const MAPS_MAP_ID = import.meta.env.VITE_GOOGLE_MAPS_MAP_ID || 'DEMO_MAP_ID';

export interface MapMarkerItem {
  id: string;
  lat: number;
  lng: number;
  title: string;
  subtitle?: string;
  detail?: string;
  kind: 'patient' | 'technician' | 'unassigned' | 'lab';
}

const PRESET_LOCALITIES = [
  { name: 'Indiranagar 12th Main, Bengaluru', city: 'Bengaluru', state: 'Karnataka', pincode: '560038', lat: 12.9718, lng: 77.6418 },
  { name: 'Koramangala 4th Block, Bengaluru', city: 'Bengaluru', state: 'Karnataka', pincode: '560034', lat: 12.9352, lng: 77.6245 },
  { name: 'Whitefield Main Rd, Bengaluru', city: 'Bengaluru', state: 'Karnataka', pincode: '560066', lat: 12.9698, lng: 77.7499 },
  { name: 'Bandra West Linking Rd, Mumbai', city: 'Mumbai', state: 'Maharashtra', pincode: '400050', lat: 19.0596, lng: 72.8295 },
  { name: 'Hauz Khas Enclave, New Delhi', city: 'New Delhi', state: 'Delhi', pincode: '110016', lat: 28.5494, lng: 77.2001 },
];

interface GmpAddressComponent {
  types: string[];
  longText?: string;
}

interface GmpPlaceInstance {
  id?: string;
  formattedAddress?: string;
  location?: { lat: () => number; lng: () => number };
  addressComponents?: GmpAddressComponent[];
  fetchFields: (opts: { fields: string[] }) => Promise<unknown>;
}

interface GmpPlacePrediction {
  placeId: string;
  text: { toString: () => string };
  toPlace: () => GmpPlaceInstance;
}

interface GmpPlacesLibrary {
  AutocompleteSessionToken: new () => unknown;
  AutocompleteSuggestion: {
    fetchAutocompleteSuggestions: (req: {
      input: string;
      includedRegionCodes?: string[];
      sessionToken?: unknown;
    }) => Promise<{ suggestions: { placePrediction?: GmpPlacePrediction }[] }>;
  };
}

// Modern Places API (New) Autocomplete using AutocompleteSuggestion + AutocompleteSessionToken
const ModernPlacesAutocomplete: React.FC<{
  onPlacePicked: (res: {
    lat: number;
    lng: number;
    formattedAddress: string;
    city?: string;
    state?: string;
    pincode?: string;
    placeId?: string;
  }) => void;
}> = ({ onPlacePicked }) => {
  const placesLib = useMapsLibrary('places') as unknown as GmpPlacesLibrary | null;
  const [query, setQuery] = useState('');
  const [suggestions, setSuggestions] = useState<
    { placeId: string; text: string; prediction: GmpPlacePrediction }[]
  >([]);
  const sessionTokenRef = useRef<unknown>(null);

  useEffect(() => {
    if (!placesLib || !query.trim() || query.trim().length < 3) {
      setSuggestions([]);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        if (!sessionTokenRef.current) {
          sessionTokenRef.current = new placesLib.AutocompleteSessionToken();
        }
        const { suggestions: raw } =
          await placesLib.AutocompleteSuggestion.fetchAutocompleteSuggestions({
            input: query,
            includedRegionCodes: ['in'],
            sessionToken: sessionTokenRef.current,
          });
        if (cancelled) return;
        const mapped = raw
          .filter((s) => Boolean(s.placePrediction))
          .map((s) => ({
            placeId: s.placePrediction!.placeId,
            text: s.placePrediction!.text.toString(),
            prediction: s.placePrediction!,
          }));
        setSuggestions(mapped);
      } catch (err) {
        console.error('Places Autocomplete error:', err);
      }
    }, 280);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [placesLib, query]);

  const handleSelect = async (pred: GmpPlacePrediction) => {
    try {
      const place = pred.toPlace();
      await place.fetchFields({
        fields: ['location', 'formattedAddress', 'addressComponents', 'id'],
      });
      sessionTokenRef.current = null; // rotate session token after place details fetch
      const loc = place.location;
      if (!loc) return;
      const components = place.addressComponents || [];
      const findComp = (type: string) =>
        components.find((c) => c.types.includes(type))?.longText || '';

      setQuery(place.formattedAddress || '');
      setSuggestions([]);
      onPlacePicked({
        lat: loc.lat(),
        lng: loc.lng(),
        formattedAddress: place.formattedAddress || '',
        city: findComp('locality') || findComp('administrative_area_level_2'),
        state: findComp('administrative_area_level_1'),
        pincode: findComp('postal_code'),
        placeId: place.id,
      });
    } catch (err) {
      console.error('Place details error:', err);
    }
  };

  return (
    <div className="relative">
      <div className="relative flex items-center">
        <Search className="pointer-events-none absolute left-3 h-4 w-4 text-slate-400" />
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search street, apartment, or locality in India..."
          className="w-full rounded-lg border border-slate-200 bg-white py-2.5 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-600 focus:outline-none"
        />
      </div>
      {suggestions.length > 0 && (
        <ul className="absolute z-30 mt-1 w-full rounded-lg border border-slate-200 bg-white py-1 shadow-lg">
          {suggestions.map((s) => (
            <li key={s.placeId}>
              <button
                type="button"
                onClick={() => handleSelect(s.prediction)}
                className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-50"
              >
                <MapPin className="h-3.5 w-3.5 shrink-0 text-sky-600" />
                <span className="truncate">{s.text}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};

// Interactive Coordinate Map Fallback when Maps key is not yet provisioned
const InteractiveCoordinateCanvas: React.FC<{
  center: { lat: number; lng: number };
  markers: MapMarkerItem[];
  selectable?: boolean;
  onMapClick?: (lat: number, lng: number) => void;
  routeLine?: { from: { lat: number; lng: number }; to: { lat: number; lng: number } } | null;
  heightClass?: string;
}> = ({ center, markers, selectable, onMapClick, routeLine, heightClass = 'h-80' }) => {
  const [activeMarker, setActiveMarker] = useState<MapMarkerItem | null>(null);
  const span = 0.08; // ~8.8km span around center

  const toPercent = (lat: number, lng: number) => {
    const x = 50 + ((lng - center.lng) / span) * 44;
    const y = 50 - ((lat - center.lat) / span) * 44;
    return {
      x: Math.max(6, Math.min(94, x)),
      y: Math.max(8, Math.min(92, y)),
    };
  };

  const handleCanvasClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!selectable || !onMapClick) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - rect.left) / rect.width) * 100;
    const py = ((e.clientY - rect.top) / rect.height) * 100;
    const lng = center.lng + ((px - 50) / 44) * span;
    const lat = center.lat - ((py - 50) / 44) * span;
    onMapClick(Number(lat.toFixed(6)), Number(lng.toFixed(6)));
  };

  const markerColors: Record<MapMarkerItem['kind'], string> = {
    patient: 'bg-emerald-600 text-white border-white',
    technician: 'bg-sky-600 text-white border-white',
    unassigned: 'bg-red-600 text-white border-white',
    lab: 'bg-slate-800 text-white border-white',
  };

  const fromPt = routeLine ? toPercent(routeLine.from.lat, routeLine.from.lng) : null;
  const toPt = routeLine ? toPercent(routeLine.to.lat, routeLine.to.lng) : null;

  return (
    <div
      onClick={handleCanvasClick}
      className={`relative w-full ${heightClass} overflow-hidden rounded-xl border border-slate-200 bg-slate-100 select-none ${
        selectable ? 'cursor-crosshair' : ''
      }`}
    >
      {/* Clean cartographic coordinate grid */}
      <svg className="absolute inset-0 h-full w-full" preserveAspectRatio="none" viewBox="0 0 100 100">
        <defs>
          <pattern id="mhGrid" width="10" height="10" patternUnits="userSpaceOnUse">
            <path d="M 10 0 L 0 0 0 10" fill="none" stroke="#cbd5e1" strokeWidth="0.3" />
          </pattern>
        </defs>
        <rect width="100" height="100" fill="#f1f5f9" />
        <rect width="100" height="100" fill="url(#mhGrid)" />
        {/* Stylized arterial road lines */}
        <path d="M 0 38 Q 40 42 100 32" fill="none" stroke="#ffffff" strokeWidth="1.6" />
        <path d="M 28 0 Q 34 50 22 100" fill="none" stroke="#ffffff" strokeWidth="1.6" />
        <path d="M 68 0 Q 64 55 78 100" fill="none" stroke="#ffffff" strokeWidth="1.4" />
        <path d="M 0 72 Q 52 66 100 76" fill="none" stroke="#ffffff" strokeWidth="1.4" />
        {fromPt && toPt && (
          <line
            x1={fromPt.x}
            y1={fromPt.y}
            x2={toPt.x}
            y2={toPt.y}
            stroke="#0284C7"
            strokeWidth="1.1"
            strokeDasharray="2.2 1.6"
          />
        )}
      </svg>

      {markers.map((m) => {
        const pt = toPercent(m.lat, m.lng);
        return (
          <button
            key={m.id}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setActiveMarker(m);
            }}
            style={{ left: `${pt.x}%`, top: `${pt.y}%` }}
            className={`absolute -translate-x-1/2 -translate-y-1/2 flex items-center gap-1 rounded-lg border-2 px-2 py-1 text-[11px] font-semibold shadow-sm transition-transform hover:scale-105 ${markerColors[m.kind]}`}
          >
            {m.kind === 'technician' ? (
              <Navigation className="h-3 w-3" />
            ) : (
              <MapPin className="h-3 w-3" />
            )}
            <span className="max-w-[110px] truncate">{m.title}</span>
          </button>
        );
      })}

      {activeMarker && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="absolute bottom-3 left-3 z-20 max-w-xs rounded-xl border border-slate-200 bg-white p-3 shadow-lg"
        >
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-slate-900">{activeMarker.title}</p>
              {activeMarker.subtitle && (
                <p className="text-xs text-slate-600">{activeMarker.subtitle}</p>
              )}
              {activeMarker.detail && (
                <p className="mt-1 text-[11px] text-slate-500">{activeMarker.detail}</p>
              )}
              <p className="mt-1 font-mono text-[10px] text-slate-400 tabular-nums">
                {activeMarker.lat.toFixed(5)}, {activeMarker.lng.toFixed(5)}
              </p>
            </div>
            <button
              type="button"
              onClick={() => setActiveMarker(null)}
              className="text-xs font-medium text-slate-400 hover:text-slate-700"
            >
              Close
            </button>
          </div>
        </div>
      )}

      <div className="pointer-events-none absolute right-3 top-3 rounded-lg border border-slate-200 bg-white/95 px-2.5 py-1 text-[11px] font-mono text-slate-600 tabular-nums shadow-xs">
        {center.lat.toFixed(4)}, {center.lng.toFixed(4)}
      </div>
    </div>
  );
};

export const MediHomeMap: React.FC<{
  center: { lat: number; lng: number };
  markers: MapMarkerItem[];
  selectable?: boolean;
  showSearch?: boolean;
  heightClass?: string;
  routeLine?: { from: { lat: number; lng: number }; to: { lat: number; lng: number } } | null;
  onSelectLocation?: (loc: {
    lat: number;
    lng: number;
    formattedAddress?: string;
    city?: string;
    state?: string;
    pincode?: string;
    placeId?: string;
  }) => void;
}> = ({
  center,
  markers,
  selectable = false,
  showSearch = false,
  heightClass = 'h-80',
  routeLine = null,
  onSelectLocation,
}) => {
  const [selectedMarker, setSelectedMarker] = useState<MapMarkerItem | null>(null);
  const [localSearch, setLocalSearch] = useState('');

  const pinPalette: Record<MapMarkerItem['kind'], { bg: string; border: string }> = {
    patient: { bg: '#059669', border: '#047857' },
    technician: { bg: '#0284C7', border: '#0369A1' },
    unassigned: { bg: '#DC2626', border: '#991B1B' },
    lab: { bg: '#0F172A', border: '#334155' },
  };

  const filteredPresets = PRESET_LOCALITIES.filter(
    (p) =>
      !localSearch.trim() ||
      p.name.toLowerCase().includes(localSearch.toLowerCase()) ||
      p.pincode.includes(localSearch.trim())
  );

  if (MAPS_API_KEY) {
    return (
      <APIProvider apiKey={MAPS_API_KEY} region="IN" language="en">
        <div className="space-y-2.5">
          {showSearch && onSelectLocation && (
            <ModernPlacesAutocomplete onPlacePicked={onSelectLocation} />
          )}
          <div className={`w-full ${heightClass} overflow-hidden rounded-xl border border-slate-200`}>
            <GoogleMap
              defaultCenter={center}
              center={center}
              defaultZoom={13}
              mapId={MAPS_MAP_ID}
              internalUsageAttributionIds={['gmp_mcp_codeassist_v1_aistudio']}
              gestureHandling="greedy"
              onClick={(ev) => {
                if (selectable && ev.detail.latLng && onSelectLocation) {
                  onSelectLocation({
                    lat: Number(ev.detail.latLng.lat.toFixed(6)),
                    lng: Number(ev.detail.latLng.lng.toFixed(6)),
                  });
                }
              }}
            >
              {markers.map((m) => (
                <AdvancedMarker
                  key={m.id}
                  position={{ lat: m.lat, lng: m.lng }}
                  title={m.title}
                  draggable={selectable && m.kind === 'patient'}
                  onDragEnd={(ev) => {
                    if (selectable && ev.latLng && onSelectLocation) {
                      onSelectLocation({
                        lat: Number(ev.latLng.lat().toFixed(6)),
                        lng: Number(ev.latLng.lng().toFixed(6)),
                      });
                    }
                  }}
                  onClick={() => setSelectedMarker(m)}
                >
                  <Pin
                    background={pinPalette[m.kind].bg}
                    borderColor={pinPalette[m.kind].border}
                    glyphColor="#FFFFFF"
                  />
                </AdvancedMarker>
              ))}

              {selectedMarker && (
                <InfoWindow
                  position={{ lat: selectedMarker.lat, lng: selectedMarker.lng }}
                  onCloseClick={() => setSelectedMarker(null)}
                >
                  <div className="max-w-xs text-xs text-slate-800">
                    <p className="font-semibold text-slate-900">{selectedMarker.title}</p>
                    {selectedMarker.subtitle && <p className="mt-0.5 text-slate-600">{selectedMarker.subtitle}</p>}
                    {selectedMarker.detail && <p className="mt-1 text-slate-500">{selectedMarker.detail}</p>}
                  </div>
                </InfoWindow>
              )}
            </GoogleMap>
          </div>
        </div>
      </APIProvider>
    );
  }

  // Interactive coordinate pin-drop map + locality selector fallback when Google Maps key is pending
  return (
    <div className="space-y-2.5">
      {showSearch && onSelectLocation && (
        <div className="space-y-2">
          <div className="relative flex items-center">
            <Search className="pointer-events-none absolute left-3 h-4 w-4 text-slate-400" />
            <input
              type="text"
              value={localSearch}
              onChange={(e) => setLocalSearch(e.target.value)}
              placeholder="Search serviceable locality or pincode (e.g., Indiranagar, 560038, Bandra)..."
              className="w-full rounded-lg border border-slate-200 bg-white py-2.5 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-sky-600 focus:outline-none"
            />
          </div>
          <div className="flex flex-wrap gap-1.5">
            {filteredPresets.map((loc) => (
              <button
                key={loc.name}
                type="button"
                onClick={() => {
                  setLocalSearch(loc.name);
                  onSelectLocation({
                    lat: loc.lat,
                    lng: loc.lng,
                    formattedAddress: loc.name,
                    city: loc.city,
                    state: loc.state,
                    pincode: loc.pincode,
                  });
                }}
                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:border-sky-300 hover:bg-sky-50 hover:text-sky-800 transition-colors"
              >
                {loc.name}
              </button>
            ))}
          </div>
        </div>
      )}

      <InteractiveCoordinateCanvas
        center={center}
        markers={markers}
        selectable={selectable}
        routeLine={routeLine}
        heightClass={heightClass}
        onMapClick={(lat, lng) => onSelectLocation?.({ lat, lng })}
      />
      {selectable && (
        <p className="text-xs text-slate-500">
          Click anywhere on the map above to pin exact home coordinates, or choose a serviceable locality preset.
        </p>
      )}
    </div>
  );
};
