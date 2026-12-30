import { useEffect, useState } from 'react';
import { ArrowUpRight, Award, CalendarCheck, Ticket, Trophy, Gift, type LucideIcon } from 'lucide-react';
import { useFlightSession } from './FlightSession';
import type { EffectivePermissions } from '../../utils/permissions';
import { formatFlight } from './ui/utils';

interface Summary {
  points: number | null;
  attendance: { present: number; total: number } | null;
  tickets: number | null;
}

interface HomeProps {
  name: string;
  role: string;
  flight?: string;
  cadet: boolean;
  linked: boolean;
  permissions: EffectivePermissions;
  ticketsCount?: number;
  navigate: (tab: string) => void;
}

export function Home({ name, role, flight, cadet, linked, permissions, ticketsCount, navigate }: HomeProps) {
  const { api } = useFlightSession();
  const { tabs, actions } = permissions;
  const [summary, setSummary] = useState<Summary>();
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    if (!cadet) return;
    let active = true;
    let busy = false;
    async function refresh() {
      if (busy || document.hidden) return;
      busy = true;
      try {
        const data = await api.getHome();
        if (data.error || !('points' in data)) throw new Error();
        if (active) {
          setSummary(data);
          setFailed(false);
        }
      } catch {
        if (active) setFailed(true);
      } finally {
        busy = false;
      }
    }
    refresh();
    const timer = setInterval(refresh, 120000 + Math.random() * 15000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [cadet, retry]);

  const attendance = summary?.attendance;
  const missing = failed ? 'Unavailable' : '…';
  function tile(tab: string, Icon: LucideIcon, label: string, value: string | number, caption: string, colour: string) {
    return (
      <button type="button" onClick={() => navigate(tab)}
        className="group relative flex items-center gap-4 rounded-xl border bg-white p-4 text-left shadow-sm transition hover:border-primary hover:shadow-md sm:p-6">
        <span className={`inline-flex shrink-0 rounded-xl p-3 ${colour}`}><Icon className="size-6" /></span>
        <span className="block grow">
          <span className="mt-0 block text-sm font-medium text-slate-600 sm:mt-0">{label}</span>
          <span className="block text-2xl font-semibold text-gray-900">{value}</span>
          <span className="block text-sm text-slate-500">{caption}</span>
        </span>
        <ArrowUpRight className="size-5 shrink-0 text-slate-400 group-hover:text-blue-600 sm:absolute sm:right-5 sm:top-5" />
      </button>
    );
  }

  return (
    <section className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm font-medium text-muted-foreground">{role}{flight && ' · ' + formatFlight(flight)}</p>
          <h2 className="mt-1 break-words text-xl font-semibold text-gray-900 sm:text-2xl">Welcome, {name}</h2>
        </div>
        <span className="flex items-center gap-2 text-sm text-muted-foreground">
          <CalendarCheck className="size-4" />{new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}
        </span>
      </div>
      {failed && <p role="alert">{summary ? 'Showing your last totals. Couldn’t refresh.' : 'Couldn’t load your totals.'} <button className="underline" onClick={() => setRetry(r => r + 1)}>Retry</button></p>}
      {cadet && !linked && <p>Ask a member of staff to link your cadet record to see your points and attendance.</p>}
      <div className="flight-tiles">
        {cadet && linked && tabs.mypoints && summary?.points !== null &&
          tile('mypoints', Award, 'My points', summary?.points ?? missing, 'All awards and attendance', 'bg-blue-50 text-blue-700')}
        {cadet && linked && tabs.myattendance && attendance !== null &&
          tile('myattendance', CalendarCheck, 'My attendance', attendance ? (attendance.total ? Math.round(100 * attendance.present / attendance.total) + '%' : 'No records') : missing,
            attendance ? `${attendance.present} of ${attendance.total} sessions attended` : 'View my register', 'bg-green-50 text-green-700')}
        {!cadet && tabs.attendance && actions.markAttendance &&
          tile('attendance', CalendarCheck, 'Attendance', 'Take register', 'Mark cadets present by flight', 'bg-green-50 text-green-700')}
        {!cadet && tabs.points && actions.givePoints &&
          tile('points', Award, 'Points', 'Give points', 'Record a new award', 'bg-blue-50 text-blue-700')}
        {tabs.tickets && (!cadet || summary?.tickets !== null) &&
          tile('tickets', Ticket, cadet ? 'My open tickets' : 'Tickets', cadet ? summary?.tickets ?? missing : ticketsCount === undefined ? 'My tickets' : ticketsCount + ' open',
            ticketsCount === undefined ? 'View requests and replies' : 'Review requests', 'bg-amber-50 text-amber-700')}
      </div>
      {(tabs.leaderboards || tabs.rewards) && (
        <div className="flight-links">
          {tabs.leaderboards && <button onClick={() => navigate('leaderboards')}>
            <Trophy /><span>Leaderboards<small>Compare flight and cadet scores</small></span><ArrowUpRight />
          </button>}
          {tabs.rewards && <button onClick={() => navigate('rewards')}>
            <Gift /><span>Rewards<small>Explore challenges and prizes</small></span><ArrowUpRight />
          </button>}
        </div>
      )}
    </section>
  );
}
