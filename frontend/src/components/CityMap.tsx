import { useEffect, useRef, useState } from 'react';
import type { DispatchOffer, OrderRecord, Restaurant, Rider } from '../types.ts';

interface CityMapProps {
  restaurants: Restaurant[];
  riders: Rider[];
  orders: OrderRecord[];
  pendingOffers: DispatchOffer[];
  selectedOrderId?: string | null;
  onSelectOrder?: (orderId: string) => void;
  height?: number;
}

const BOUNDS = {
  minLat: 12.904,
  maxLat: 12.992,
  minLng: 77.584,
  maxLng: 77.658,
};

const NEIGHBORHOODS = [
  { name: 'Indiranagar', lat: 12.978, lng: 77.641 },
  { name: 'Church St', lat: 12.975, lng: 77.606 },
  { name: 'Koramangala', lat: 12.936, lng: 77.624 },
  { name: 'HSR Layout', lat: 12.912, lng: 77.644 },
  { name: 'Richmond Town', lat: 12.961, lng: 77.596 },
  { name: 'Domlur', lat: 12.96, lng: 77.638 },
];

export function CityMap({
  restaurants,
  riders,
  orders,
  pendingOffers,
  selectedOrderId,
  onSelectOrder,
  height = 410,
}: CityMapProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [hovered, setHovered] = useState<{ label: string; meta: string; x: number; y: number } | null>(null);

  const project = (lat: number, lng: number, w: number, h: number) => {
    const pad = 34;
    const x = pad + ((lng - BOUNDS.minLng) / (BOUNDS.maxLng - BOUNDS.minLng)) * (w - pad * 2);
    const y = h - pad - ((lat - BOUNDS.minLat) / (BOUNDS.maxLat - BOUNDS.minLat)) * (h - pad * 2);
    return { x, y };
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    if (!canvas || !wrap) return;

    const width = wrap.clientWidth || 720;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Light technical map ground
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, width, height);

    // 1.1km Spatial geohash cell grid (matching GeoIndex 0.01 deg cells)
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 0.75;
    for (let lat = 12.91; lat <= 12.99; lat += 0.01) {
      const p1 = project(lat, BOUNDS.minLng, width, height);
      const p2 = project(lat, BOUNDS.maxLng, width, height);
      ctx.beginPath();
      ctx.moveTo(0, p1.y);
      ctx.lineTo(width, p2.y);
      ctx.stroke();
    }
    for (let lng = 77.59; lng <= 77.655; lng += 0.01) {
      const p1 = project(BOUNDS.minLat, lng, width, height);
      const p2 = project(BOUNDS.maxLat, lng, width, height);
      ctx.beginPath();
      ctx.moveTo(p1.x, 0);
      ctx.lineTo(p2.x, height);
      ctx.stroke();
    }

    // Subtle arterial guide lines
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 2;
    ctx.beginPath();
    const a1 = project(12.976, 77.588, width, height);
    const a2 = project(12.978, 77.648, width, height);
    const a3 = project(12.922, 77.642, width, height);
    ctx.moveTo(a1.x, a1.y);
    ctx.lineTo(a2.x, a2.y);
    ctx.lineTo(a3.x, a3.y);
    ctx.stroke();

    // Neighborhood labels
    ctx.font = '500 10px "DM Sans", sans-serif';
    ctx.fillStyle = '#94a3b8';
    for (const n of NEIGHBORHOODS) {
      const pt = project(n.lat, n.lng, width, height);
      ctx.fillText(n.name, pt.x + 8, pt.y + 14);
    }

    // Active order delivery routes
    for (const ord of orders) {
      if (ord.status === 'DELIVERED' || ord.status === 'CANCELLED') continue;
      const pStart = project(ord.pickup.lat, ord.pickup.lng, width, height);
      const pEnd = project(ord.dropoff.lat, ord.dropoff.lng, width, height);
      const isSelected = selectedOrderId === ord.id;

      ctx.save();
      ctx.beginPath();
      ctx.setLineDash(isSelected ? [] : [4, 4]);
      ctx.strokeStyle =
        isSelected
          ? '#dc2626'
          : ord.status === 'PICKED_UP'
          ? 'rgba(2, 132, 199, 0.55)'
          : ord.status === 'READY'
          ? 'rgba(220, 38, 38, 0.5)'
          : 'rgba(148, 163, 184, 0.5)';
      ctx.lineWidth = isSelected ? 2.4 : 1.4;
      ctx.moveTo(pStart.x, pStart.y);
      ctx.lineTo(pEnd.x, pEnd.y);
      ctx.stroke();
      ctx.restore();

      // Dropoff marker
      ctx.fillStyle = isSelected ? '#dc2626' : '#0f172a';
      ctx.beginPath();
      ctx.arc(pEnd.x, pEnd.y, isSelected ? 5 : 3.2, 0, Math.PI * 2);
      ctx.fill();
      if (isSelected) {
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
    }

    // Pending dispatch offer arcs (rider -> pickup)
    for (const offer of pendingOffers) {
      const ord = orders.find((o) => o.id === offer.order_id);
      const rid = riders.find((r) => r.id === offer.rider_id);
      if (!ord || !rid) continue;
      const pR = project(rid.lat, rid.lng, width, height);
      const pP = project(ord.pickup.lat, ord.pickup.lng, width, height);
      ctx.save();
      ctx.beginPath();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = '#d97706';
      ctx.lineWidth = 2;
      ctx.moveTo(pR.x, pR.y);
      ctx.lineTo(pP.x, pP.y);
      ctx.stroke();
      ctx.restore();
    }

    // Restaurants (crisp dark square markers)
    for (const rest of restaurants) {
      const pt = project(rest.lat, rest.lng, width, height);
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(pt.x - 5, pt.y - 5, 10, 10);
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.strokeRect(pt.x - 5, pt.y - 5, 10, 10);
    }

    // Riders
    for (const rid of riders) {
      const pt = project(rid.lat, rid.lng, width, height);
      const color =
        rid.status === 'offline'
          ? '#94a3b8'
          : rid.status === 'busy'
          ? '#0284c7'
          : '#16a34a';

      if (rid.status !== 'offline') {
        ctx.fillStyle =
          rid.status === 'busy' ? 'rgba(2, 132, 199, 0.14)' : 'rgba(22, 163, 74, 0.14)';
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 11, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 5.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.stroke();

      // Capacity count inside busy riders carrying 2 batched orders
      if (rid.active_order_ids.length >= 2) {
        ctx.font = '700 8px "JetBrains Mono", monospace';
        ctx.fillStyle = '#ffffff';
        ctx.textAlign = 'center';
        ctx.fillText(String(rid.active_order_ids.length), pt.x, pt.y + 2.8);
        ctx.textAlign = 'left';
      }
    }
  }, [restaurants, riders, orders, pendingOffers, selectedOrderId, height]);

  const handleMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const w = rect.width;
    const h = rect.height;

    for (const rid of riders) {
      const pt = project(rid.lat, rid.lng, w, h);
      if (Math.hypot(pt.x - mx, pt.y - my) < 12) {
        const ageSec = Math.round((Date.now() - rid.last_ping_ms) / 1000);
        setHovered({
          label: rid.name,
          meta: `${rid.status} · ${rid.active_order_ids.length}/${rid.capacity} load · ping ${ageSec}s ago`,
          x: pt.x,
          y: pt.y,
        });
        return;
      }
    }

    for (const rest of restaurants) {
      const pt = project(rest.lat, rest.lng, w, h);
      if (Math.hypot(pt.x - mx, pt.y - my) < 12) {
        setHovered({
          label: rest.name,
          meta: `${rest.cuisine} · avg prep ${rest.avg_prep_min}m`,
          x: pt.x,
          y: pt.y,
        });
        return;
      }
    }

    for (const ord of orders) {
      if (ord.status === 'DELIVERED' || ord.status === 'CANCELLED') continue;
      const pt = project(ord.dropoff.lat, ord.dropoff.lng, w, h);
      if (Math.hypot(pt.x - mx, pt.y - my) < 11) {
        setHovered({
          label: ord.id,
          meta: `${ord.status} · ETA ${ord.eta?.total_eta_min ?? '--'}m`,
          x: pt.x,
          y: pt.y,
        });
        return;
      }
    }

    setHovered(null);
  };

  const handleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!onSelectOrder) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    for (const ord of orders) {
      if (ord.status === 'DELIVERED' || ord.status === 'CANCELLED') continue;
      const pt = project(ord.dropoff.lat, ord.dropoff.lng, rect.width, rect.height);
      if (Math.hypot(pt.x - mx, pt.y - my) < 14) {
        onSelectOrder(ord.id);
        return;
      }
    }
  };

  return (
    <div ref={wrapRef} className="relative w-full overflow-hidden rounded-lg border border-slate-200 bg-slate-50">
      <canvas
        ref={canvasRef}
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHovered(null)}
        onClick={handleClick}
        className="block w-full cursor-crosshair"
        style={{ height }}
      />
      {hovered && (
        <div
          className="pointer-events-none absolute z-10 max-w-[240px] -translate-x-1/2 -translate-y-full rounded-md border border-slate-200 bg-white px-2.5 py-1.5 shadow-sm"
          style={{ left: Math.min(Math.max(hovered.x, 90), (wrapRef.current?.clientWidth || 600) - 90), top: Math.max(hovered.y - 10, 44) }}
        >
          <div className="truncate text-xs font-semibold text-slate-900">{hovered.label}</div>
          <div className="truncate font-mono text-[11px] text-slate-500">{hovered.meta}</div>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 border-t border-slate-200 bg-white px-4 py-2 text-[11px] text-slate-600">
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-2.5 rounded-full bg-emerald-600" />
          Available rider
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-2.5 rounded-full bg-sky-600" />
          On delivery
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-2.5 rounded-full bg-slate-400" />
          Offline (&gt;60s silent)
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-2.5 bg-slate-900" />
          Restaurant
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-0.5 w-4 border-t-2 border-dashed border-amber-600" />
          Pending offer
        </span>
        <span className="ml-auto font-mono text-[11px] text-slate-400">
          Geohash Grid 1.1km · Bangalore Core
        </span>
      </div>
    </div>
  );
}
