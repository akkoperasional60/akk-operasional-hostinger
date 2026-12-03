import type { Schedule } from '../types';
const clean = (v: unknown) => String(v || '').trim();
const identity = (v: unknown) => clean(v).toLowerCase().replace(/^(crw-|usr-)/, '');
export function compareCrewPlan(s: Schedule) {
  return (['driver', 'helper'] as const).map(slot => {
    const audit = [...(s.crewClaimAudit || [])].reverse().find(a => a.slot === slot);
    const member = slot === 'driver' ? s.portalCrew : s.portalCrewHelper;
    const memberId = slot === 'driver' ? s.portalCrewId : s.portalCrewHelperId;
    const actual = audit ? { id: audit.actorId, name: audit.actorName } : memberId ? { id: memberId, name: member?.name || '' } : undefined;
    const planned = s.adminCrewPlan?.[slot];
    const known = Boolean(planned && (clean(planned.id) || clean(planned.name)));
    const same = Boolean(known && actual && (identity(planned?.id) && identity(planned?.id) === identity(actual.id) || clean(planned?.name) && clean(planned?.name).toLowerCase() === clean(actual.name).toLowerCase()));
    return { slot, planned, actual, known, status: !known ? 'Rencana tidak tersedia' : !actual ? 'Belum Diambil di Portal' : same ? 'Sesuai Jadwal' : 'Diganti Kru Lain' };
  });
}
