/**
 * Who drives a trip, and putting a driver on it.
 *
 * What the server does (read, not guessed):
 *   - GET /api/business-os/transit/drivers (transit.drivers.manage) without dates sends every assignment.
 *     The whole roster is read because an assignment keeps the day it was made for: once a trip is moved
 *     to another day, asking by the trip's day would miss its driver
 *   - GET /api/business-os/employees?status=ACTIVE (employees.view) is the only list of who can be chosen
 *   - POST /api/business-os/transit/drivers/assign (transit.drivers.manage) { employeeId, tripId, vehicleId,
 *     assignmentDate, role } answers 201 { success, assignment }. It refuses another role, a closed trip
 *     (409) and a trip that overlaps another of the driver's (409, only when both have an arrival time).
 *     Read the latest team and roster before assigning. After a lost answer, check the roster before retrying.
 *   - no route takes an assignment off a trip in a guarded way, so none is offered
 */
import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, UserCheck, UserPlus } from '@/components/icons';
import { Button, Dialog, Select, Skel, Tag } from '@/components/instrument';
import { FormProblem, LoadFailed, NoRight, Notice } from '@/components/transit/TransitBits';
import { employeeApi, transitOpsApi } from '@/lib/marketplaceApi';
import { ASK_NOW } from '@/lib/liveRead';
import { toast } from '@/lib/toast';
import { humanize, serverSaid, vehicleName, when } from '@/lib/transitView';
import {
  appeared, ASSIGNMENT_STATUS, candidates, clashUnchecked, confirmsAssignment, driverLabel, isLive, onTrip, otherTrips, rosterDay, surelyRefused, takesDrivers,
} from '@/lib/tripDriverModel';

const ROSTER = {
  ...ASK_NOW,
  queryKey: ['transit-roster', 'all'],
  queryFn: async () => {
    const answer = await transitOpsApi.drivers();
    if (!Array.isArray(answer?.roster)) throw new Error('The server answered the roster in a shape this page does not know.');
    return answer.roster;
  },
};
const TEAM = {
  ...ASK_NOW,
  queryKey: ['transit-active-team'],
  queryFn: async () => {
    const answer = await employeeApi.list({ status: 'ACTIVE' });
    if (!Array.isArray(answer?.employees)) throw new Error('The server answered the team in a shape this page does not know.');
    return answer.employees;
  },
};

export default function TripDrivers({ trip, maySeeTeam, onClose, onTripChanged }) {
  const qc = useQueryClient();
  const [employeeId, setEmployeeId] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  // After a lost answer: { sent, name, before } while it is not known whether the driver was put on.
  const [unknown, setUnknown] = useState(null);
  const [listed, setListed] = useState('');   // the name the roster shows after a lost answer
  const [moved, setMoved] = useState('');     // the new departure, when the trip changed day meanwhile
  const sending = useRef(false);

  const fresh = { staleTime: 0, refetchOnMount: 'always' };
  const rosterQ = useQuery({ ...ROSTER, ...fresh });
  const open = takesDrivers(trip);
  const teamQ = useQuery({ ...TEAM, ...fresh, enabled: maySeeTeam && open });

  const roster = rosterQ.data || [];
  const rows = onTrip(roster, trip.id);
  const drivers = rows.filter((a) => isLive(a) && a.role === 'DRIVER');
  const choices = candidates(teamQ.data, roster, trip.id);
  const chosen = choices.find((e) => e.id === employeeId) || null;
  const others = chosen ? otherTrips(roster, chosen.id, trip) : [];

  // A read already under way may have started before the change: it is not the answer.
  const readNow = async (query) => {
    await qc.cancelQueries({ queryKey: query.queryKey });
    return qc.fetchQuery({ ...query, staleTime: 0, retry: false });
  };

  /** After an assignment with no usable answer: what the roster says now. */
  const lookUp = async (asked, said) => {
    try {
      const now = await readNow(ROSTER);
      setUnknown(null);
      if (appeared(now, asked.before, asked.sent)) {
        setListed(asked.name);
        setEmployeeId('');
      } else {
        setProblem(`${said ? `${said} ` : ''}The server did not confirm the assignment, and the roster does not show it. You can try again: the roster is read again before anything is sent.`);
      }
    } catch {
      setUnknown(asked);
    }
  };

  const once = async (work) => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setProblem('');
    setListed('');
    setMoved('');
    try { await work(); } finally { sending.current = false; setBusy(false); }
  };

  const assign = (event) => {
    event.preventDefault();
    if (!chosen || unknown || !open) return;
    const name = driverLabel(chosen);
    const shown = new Set(rows.filter(isLive).map((a) => a.id));
    once(async () => {
      let now; let team;
      try {
        [now, team] = await Promise.all([readNow(ROSTER), readNow(TEAM)]);
      } catch (e) {
        setProblem(`Nothing was sent: the roster and the team could not be read again. ${serverSaid(e, '')}`.trim());
        return;
      }
      if (onTrip(now, trip.id).some((a) => isLive(a) && !shown.has(a.id))) {
        setProblem('Nothing was sent: someone was put on this trip while it was open here. Check the list above, then assign if it is still needed.');
        return;
      }
      if (!candidates(team, now, trip.id).some((e) => e.id === chosen.id)) {
        setProblem(`Nothing was sent: ${name} can no longer be put on this trip.`);
        setEmployeeId('');
        return;
      }
      const sent = {
        employeeId: chosen.id, tripId: trip.id, vehicleId: trip.vehicleId || trip.vehicle?.id, assignmentDate: rosterDay(trip.departureAt), role: 'DRIVER',
      };
      const asked = { sent, name, before: now.map((a) => a.id) };
      let answer;
      try {
        answer = await transitOpsApi.assignDriver(sent);
      } catch (e) {
        if (!surelyRefused(e)) { await lookUp(asked, e.statusCode === 400 ? serverSaid(e, '') : ''); return; }
        const said = serverSaid(e, 'The driver could not be assigned.');
        setProblem(said);
        // The rights are asked for again after a 403, and this dialog closes when the right is gone.
        if (e.statusCode === 403) toast.stop(said);
        if (e.statusCode === 409) { // the trip or the roster on screen is out of date
          qc.invalidateQueries({ queryKey: ['transit-roster'] });
          onTripChanged();
        }
        return;
      }
      if (!confirmsAssignment(answer, sent)) { await lookUp(asked, ''); return; }
      toast.go(`${name} is on ${trip.routeName}`);
      setEmployeeId('');
      const leaves = answer.assignment.trip?.departureAt;
      if (leaves && rosterDay(leaves) !== sent.assignmentDate) { setMoved(leaves); onTripChanged(); }
      qc.invalidateQueries({ queryKey: ['transit-roster'] });
    });
  };

  const close = () => { if (!sending.current) onClose(); };

  const form = () => {
    if (!open) return <p className="i-text" style={{ margin: 0 }}>This trip is closed, so nobody can be put on it.</p>;
    if (!maySeeTeam) return <NoRight what="the team, so a driver cannot be chosen here" right="employees.view" />;
    if (teamQ.isError) return <LoadFailed query={teamQ} subject="the team" inline />;
    if (teamQ.isLoading) return <Skel style={{ height: 40 }} />;
    if (!rosterDay(trip.departureAt)) return <Notice tone="hold" icon={AlertTriangle}>This trip has no departure time, so nobody can be rostered for it.</Notice>;
    if (choices.length === 0) {
      return <Notice tone="hold" icon={AlertTriangle}>No active driver or manager is left to choose. Drivers are added on the Team page.</Notice>;
    }
    return (
      <>
        {drivers.length > 0 && (
          <Notice tone="hold" icon={AlertTriangle}>
            This trip has a driver. Assigning another adds them beside {driverLabel(drivers[0].employee)}; it takes nobody off.
          </Notice>
        )}
        <Select
          label="Driver" value={chosen ? employeeId : ''} disabled={busy}
          onChange={(e) => { setEmployeeId(e.target.value); setProblem(''); setListed(''); setMoved(''); }}
          options={[{ value: '', label: 'Select a driver...' }, ...choices.map((e) => ({
            value: e.id,
            label: `${driverLabel(e)} (${[e.user?.username && e.title, humanize(e.role)].filter(Boolean).join(', ')})`,
          }))]}
        />
        {others.length > 0 && (
          <div className="i-small" data-testid="driver-other-trips">
            Also on: {others.slice(0, 3).map((a) => `${a.trip.routeName}, ${when(a.trip.departureAt)}`).join('; ')}{others.length > 3 ? `; and ${others.length - 3} more` : ''}.
          </div>
        )}
        {chosen && clashUnchecked(trip, others) && (
          <Notice tone="hold" icon={AlertTriangle}>
            {trip.arrivalAt ? 'One of their other trips has no arrival time' : 'This trip has no arrival time'}, so the server cannot check for a clash. Check that they are free.
          </Notice>
        )}
        <p className="i-small" style={{ margin: 0 }}>An assignment cannot be taken off a trip in the portal, so check the name first.</p>
      </>
    );
  };

  const canSend = open && maySeeTeam && !unknown && rosterQ.isSuccess && teamQ.isSuccess && choices.length > 0;
  return (
    <Dialog containFocus open onClose={close} title={`Drivers · ${trip.routeName}`} width={480}>
      <form onSubmit={assign} style={{ display: 'grid', gap: 14 }}>
        <div className="i-small">
          Leaves {when(trip.departureAt)} · {vehicleName(trip.vehicle)}{trip.vehicle?.licensePlate ? `, ${trip.vehicle.licensePlate}` : ''}
        </div>

        {rosterQ.isError ? <LoadFailed query={rosterQ} subject="the roster" inline />
          : rosterQ.isLoading ? <Skel style={{ height: 48 }} />
            : rows.length === 0 ? <p className="i-text" style={{ margin: 0 }}>Nobody is assigned to this trip.</p>
              : (
                <ul aria-label="On this trip" style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 8 }}>
                  {rows.map((a) => {
                    const st = ASSIGNMENT_STATUS[a.status] || { label: humanize(a.status) || 'Unknown', tone: 'neutral' };
                    return (
                      <li key={a.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                        <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                          <span className="i-strong">{driverLabel(a.employee)}</span> <span className="i-small">{humanize(a.role)}</span>
                        </span>
                        <Tag tone={st.tone}>{st.label}</Tag>
                      </li>
                    );
                  })}
                </ul>
              )}

        {moved && (
          <Notice tone="hold" icon={AlertTriangle} role="alert" title="The trip was moved to another day">
            It now leaves {when(moved)}. The driver is on the trip, but the Drivers page lists them on the day it had before. Tell them the new time.
          </Notice>
        )}
        {listed && (
          <Notice tone="cool" icon={UserCheck} role="status" title={`The roster shows ${listed} on this trip`}>
            The answer to your request was lost, so the roster was read again. It does not need to be sent again.
          </Notice>
        )}
        {unknown && (
          <Notice tone="hold" icon={AlertTriangle} role="alert" title={`It is not known whether ${unknown.name} was assigned`}>
            The answer was lost and the roster could not be read. Check the roster before assigning anyone.
          </Notice>
        )}
        {problem && <FormProblem>{problem}</FormProblem>}
        {!unknown && !rosterQ.isError && form()}

        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
          <Button type="button" variant="ghost" disabled={busy} onClick={close}>Close</Button>
          {unknown && <Button type="button" variant="primary" busy={busy} onClick={() => once(() => lookUp(unknown, ''))}>Check the roster</Button>}
          {canSend && <Button type="submit" variant="primary" icon={UserPlus} busy={busy} disabled={!chosen}>Assign driver</Button>}
        </div>
      </form>
    </Dialog>
  );
}
