export function haversineDistanceKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
  return R * (2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)));
}

export interface ServiceableAreaLike {
  id: number;
  city: string;
  areaName: string;
  pincode: string;
  centerLat: number;
  centerLng: number;
  radiusKm: number;
  isActive: boolean;
}

export function findMatchingServiceArea(
  lat: number,
  lng: number,
  pincode: string | undefined,
  areas: ServiceableAreaLike[]
): ServiceableAreaLike | null {
  const activeAreas = areas.filter((a) => a.isActive);
  let bestArea: ServiceableAreaLike | null = null;
  let bestDist = Infinity;

  for (const area of activeAreas) {
    const dist = haversineDistanceKm(lat, lng, area.centerLat, area.centerLng);
    if (dist <= area.radiusKm && dist < bestDist) {
      bestArea = area;
      bestDist = dist;
    }
  }
  if (bestArea) return bestArea;

  if (pincode) {
    const byPin = activeAreas.find((a) => a.pincode.trim() === pincode.trim());
    if (byPin) return byPin;
  }
  return null;
}

export interface TechnicianCandidateInput {
  id: number;
  userId: number;
  employeeCode: string;
  fullName: string;
  mobileNumber: string;
  verificationStatus: string;
  isAvailable: boolean;
  workingHours: { start: string; end: string; days: number[] };
  skills: string[];
  maxConcurrentJobs: number;
  activeWorkload: number;
  homeServiceAreaId: number | null;
  assignedLaboratoryId: number | null;
  currentLat: number | null;
  currentLng: number | null;
}

export interface RankedTechnician {
  technician: TechnicianCandidateInput;
  distanceKm: number;
  estimatedEtaMins: number;
  score: number;
  eligible: boolean;
  reasons: string[];
}

function parseSlotStartHour(slot: string): number {
  const match = slot.match(/(\d{1,2}):(\d{2})\s*(AM|PM)?/i);
  if (!match) return 8;
  let hour = parseInt(match[1], 10);
  const meridiem = match[3]?.toUpperCase();
  if (meridiem === 'PM' && hour !== 12) hour += 12;
  if (meridiem === 'AM' && hour === 12) hour = 0;
  return hour;
}

export function rankTechniciansForBooking(params: {
  collectionLat: number;
  collectionLng: number;
  scheduledDate: string;
  scheduledSlot: string;
  bookingServiceAreaId: number | null;
  requiredSkills: string[];
  technicians: TechnicianCandidateInput[];
  conflictingTechnicianIds: Set<number>;
}): RankedTechnician[] {
  const {
    collectionLat,
    collectionLng,
    scheduledDate,
    scheduledSlot,
    bookingServiceAreaId,
    requiredSkills,
    technicians,
    conflictingTechnicianIds,
  } = params;

  const parsedDate = new Date(`${scheduledDate}T00:00:00`);
  const dayOfWeek = Number.isNaN(parsedDate.getTime())
    ? 1
    : parsedDate.getDay() === 0
      ? 7
      : parsedDate.getDay();
  const slotHour = parseSlotStartHour(scheduledSlot);

  return technicians
    .map((tech) => {
      const reasons: string[] = [];
      let eligible = true;

      if (tech.verificationStatus !== 'verified') {
        eligible = false;
        reasons.push('Verification pending or suspended');
      }
      if (!tech.isAvailable) {
        eligible = false;
        reasons.push('Currently marked unavailable');
      }
      if (tech.activeWorkload >= tech.maxConcurrentJobs) {
        eligible = false;
        reasons.push(`At max concurrent load (${tech.activeWorkload}/${tech.maxConcurrentJobs})`);
      }
      if (conflictingTechnicianIds.has(tech.id)) {
        eligible = false;
        reasons.push('Already booked in this time slot');
      }

      const wh = tech.workingHours || { start: '06:30', end: '20:30', days: [1, 2, 3, 4, 5, 6, 7] };
      const startHour = parseInt((wh.start || '06:30').split(':')[0], 10);
      const endHour = parseInt((wh.end || '20:30').split(':')[0], 10);
      const allowedDays = Array.isArray(wh.days) ? wh.days : [1, 2, 3, 4, 5, 6, 7];

      if (!allowedDays.includes(dayOfWeek) || slotHour < startHour || slotHour >= endHour) {
        eligible = false;
        reasons.push('Outside scheduled shift hours');
      }

      const missingSkills = requiredSkills.filter((s) => !(tech.skills || []).includes(s));
      if (missingSkills.length > 0) {
        eligible = false;
        reasons.push(`Missing skill: ${missingSkills.join(', ')}`);
      }

      const distanceKm =
        tech.currentLat != null && tech.currentLng != null
          ? haversineDistanceKm(tech.currentLat, tech.currentLng, collectionLat, collectionLng)
          : 12;

      const estimatedEtaMins = Math.max(8, Math.round(distanceKm * 3.2 + 6));
      const areaMatch = bookingServiceAreaId != null && tech.homeServiceAreaId === bookingServiceAreaId;

      if (distanceKm > 35 && !areaMatch) {
        eligible = false;
        reasons.push(`Outside service zone (${distanceKm.toFixed(1)} km away)`);
      }

      const distanceScore = Math.max(0, 45 - distanceKm * 2.5);
      const workloadScore = Math.max(0, (1 - tech.activeWorkload / Math.max(1, tech.maxConcurrentJobs)) * 25);
      const areaScore = areaMatch ? 20 : 5;
      const skillScore = missingSkills.length === 0 ? 10 : 0;

      const score = eligible
        ? Number((distanceScore + workloadScore + areaScore + skillScore).toFixed(1))
        : 0;

      return {
        technician: tech,
        distanceKm: Number(distanceKm.toFixed(2)),
        estimatedEtaMins,
        score,
        eligible,
        reasons,
      };
    })
    .sort((a, b) => Number(b.eligible) - Number(a.eligible) || b.score - a.score || a.distanceKm - b.distanceKm);
}
