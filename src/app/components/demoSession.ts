import type { api as liveApi } from '../../utils/api';

export const roleNames = { cadet: 'Cadet', staff: 'Staff', pointgiver: 'Point giver' };
export type DemoRole = keyof typeof roleNames;

const date = (daysAgo = 0) => new Date(Date.now() - daysAgo * 86400000).toISOString();
const roster = ['Alex Morgan', 'Sam Ellis', 'Taylor Reed', 'Jamie Shaw', 'Jordan Bell', 'Riley Patel']
  .map((name, i) => ({ name, id: 'sample' + i, flight: String(1 + Math.floor(i / 2)), isNco: false }));
const alex = roster[0];
const sum = (rows: { points: number }[]) => rows.reduce((total, row) => total + row.points, 0);

// One private set of sample records per demonstration. Never delegate missing methods to the real client.
export function createDemoSession() {
  const awards = roster.map((c, i) => ({
    id: crypto.randomUUID(), cadetName: c.name, flight: c.flight, date: date(i + 1),
    points: [12, 8, 16, 5, 10, 7][i], reason: ['Drill practice', 'Uniform inspection', 'Teamwork'][i % 3],
    type: 'general', givenBy: 'Sgt Lee',
  }));
  const bulks = [2, 5, 9, 12].map(days => ({
    id: crypto.randomUUID(), date: date(days).slice(0, 10) + 'T00:00:00.000Z', flightFilter: 'all',
    totalRecords: roster.length, totalPresent: 5, submittedBy: 'Sgt Lee',
  }));
  const records = bulks.flatMap((bulk, index) => roster.map((c, i) => ({
    id: crypto.randomUUID(), bulkId: bulk.id, date: bulk.date, flight: c.flight, cadetName: c.name,
    status: index === i ? 'absent' : 'present', submittedBy: bulk.submittedBy,
  })));
  const tickets = [{
    id: crypto.randomUUID(), createdAt: date(1), type: 'Request', category: 'Badges',
    description: 'Could you check my points for the first aid badge?', status: 'open',
    comments: [{ id: crypto.randomUUID(), text: 'Thanks Alex, we will check the register.', author: 'Sgt Lee', createdAt: date() }],
  }];
  const suggestions = [{ id: crypto.randomUUID(), title: 'Simulator evening', description: 'A team flying challenge',
    status: 'approved', suggestedAt: date(4), suggestedBy: alex.id, suggestedByName: alex.name, voteCount: 6, hasVoted: false }];

  const votes = new Set<string>();

  function points() {
    const seen = new Set<string>();
    const rows = [...awards];
    for (const record of records) {
      const key = record.cadetName + record.date.slice(0, 10);
      if (record.status !== 'present' || seen.has(key)) continue;
      seen.add(key);
      rows.push({ ...record, points: 2, givenBy: record.submittedBy, reason: 'Attendance', type: 'attendance' });
    }
    return rows.sort((a, b) => b.date.localeCompare(a.date));
  }

  function leaderboard({ start = '', end = '' } = {}) {
    const rows = points().filter(r => r.date.slice(0, 10) >= start && (!end || r.date.slice(0, 10) <= end));
    const detailedLeaderboard = roster.flatMap(c => {
      const entries = rows.filter(r => r.cadetName === c.name);
      const attendancePoints = sum(entries.filter(r => r.type === 'attendance'));
      return entries.length ? [{ ...c, attendancePoints, flightPoints: sum(entries) - attendancePoints, totalPoints: sum(entries) }] : [];
    }).sort((a, b) => b.totalPoints - a.totalPoints);
    const cadetLeaderboard = detailedLeaderboard.map(c => ({ name: c.name, points: c.totalPoints }));
    const flightLeaderboard = [...new Set(rows.map(r => r.flight))].map(flight => {
      const entries = rows.filter(r => r.flight === flight);
      const attendancePoints = sum(entries.filter(r => r.type === 'attendance'));
      return { flight, points: sum(entries), attendancePoints, flightPoints: sum(entries) - attendancePoints };
    }).sort((a, b) => b.points - a.points);
    return { detailedLeaderboard, cadetLeaderboard, flightLeaderboard,
      recentPoints: rows.filter(r => r.type !== 'attendance').slice(0, 20),
      winnersCadets: cadetLeaderboard.filter(c => c.points === cadetLeaderboard[0].points),
      winnersFlights: flightLeaderboard.filter(f => f.points === flightLeaderboard[0].points) };
  }

  function attendanceSummary() {
    const summary = roster.map(c => {
      const entries = records.filter(r => r.cadetName === c.name);
      const totalPresent = entries.filter(r => r.status === 'present').length;
      return { cadetName: c.name, flight: c.flight, totalRecords: entries.length, totalPresent,
        totalAbsent: entries.length - totalPresent, attendanceRate: Math.round(100 * totalPresent / entries.length) };
    });
    const totalPresent = records.filter(r => r.status === 'present').length;
    return { summary, stats: { totalPresent, totalAbsent: records.length - totalPresent,
      averageAttendanceRate: Math.round(100 * totalPresent / records.length) } };
  }

  return (role: DemoRole) => {
    const name = role === 'cadet' ? alex.name : role === 'staff' ? 'Flt Lt Brooks' : 'Sgt Lee';
    const id = role === 'cadet' ? alex.id : role;
    const user = { id, name, role, email: '', user_metadata: { role, name, flight: role === 'staff' ? 'HQ' : '1',
      cadetName: role === 'cadet' ? name : undefined, cadetId: role === 'cadet' ? id : undefined } };
    const mine = () => points().filter(p => p.cadetName === name);
    const client = {
      getHome: async () => {
        const list = records.filter(r => r.cadetName === name);
        return { points: sum(mine()), tickets: tickets.length,
          attendance: { total: list.length, present: list.filter(r => r.status === 'present').length } };
      },
      getMyPoints: async () => ({ points: mine(), total: sum(mine()) }),
      getMyAttendance: async () => records.filter(r => r.cadetName === name),
      getLeaderboards: async (range?: { start?: string; end?: string }) => leaderboard(range),
      getCadets: async () => [...roster],
      getPoints: async () => points(),
      createPoint: async (entry: typeof awards[number]) => {
        const award = { ...entry, id: crypto.randomUUID(), givenBy: name };
        awards.unshift(award);
        return award;
      },
      getAttendanceSummary: async () => attendanceSummary(),
      getAttendanceBulks: async () => [...bulks],
      getAttendanceBulkRecords: async (key: string) => records.filter(r => r.bulkId === key),
      createBulkAttendance: async ({ entries, date, flightFilter, requestId }: Parameters<typeof liveApi.createBulkAttendance>[0]) => {
        const before = points().length;
        const bulk = { id: requestId, date, flightFilter, submittedBy: name, totalRecords: entries.length,
          totalPresent: entries.filter(e => e.status === 'present').length };
        bulks.unshift(bulk);
        records.unshift(...entries.map(e => ({ ...e, id: crypto.randomUUID(), bulkId: requestId, submittedBy: name })));
        return { ...bulk, pointsAwarded: points().length - before };
      },
      updateAttendanceStatus: async (key: string, status: string) => {
        const record = records.find(r => r.id === key)!;
        record.status = status;
        const bulk = bulks.find(b => b.id === record.bulkId)!;
        bulk.totalPresent = records.filter(r => r.bulkId === bulk.id && r.status === 'present').length;
        return { record, bulkTotalPresent: bulk.totalPresent };
      },
      getTickets: async () => ({ tickets: [...tickets] }),
      createTicket: async (form: FormData) => {
        const ticket = { id: crypto.randomUUID(), type: String(form.get('type')), category: String(form.get('category')),
          description: String(form.get('description')), status: 'open', comments: [], createdAt: date() };
        tickets.unshift(ticket);
        return { ticket };
      },
      updateTicket: async (key: string, data: { comment: string }) => {
        const ticket = tickets.find(t => t.id === key)!;
        ticket.comments.push({ id: crypto.randomUUID(), author: name, text: data.comment, createdAt: date() });
        return { ticket: { ...ticket } };
      },
      getNotifications: async () => [],
      getRecentPointsCount: async () => ({ count: awards.length }),
      getActiveRewardsCount: async () => ({ count: 1 }),
      getRewards: async () => [{ id: 'demo', title: 'Flight challenge', howToWin: 'Earn the most points this month',
        prize: 'Choose the next team activity', status: 'active', endsAt: date(-14), createdAt: date(14) }],
      getPotentialRewards: async () => [],
      getRewardSuggestions: async () => suggestions.map(item => ({
        ...item, hasVoted: votes.has(id + ':' + item.id),
      })),
      createRewardSuggestion: async (entry: {title: string; description?: string}) => {
        const item = { title: entry.title, description: entry.description || '', id: crypto.randomUUID(), suggestedBy: id,
          suggestedByName: name, suggestedAt: date(), voteCount: 0, hasVoted: false, status: 'pending' };
        suggestions.push(item);
        return item;
      },
      voteRewardSuggestion: async (key: string) => {
        const item = suggestions.find(s => s.id === key)!;
        const vote = id + ':' + key;
        const voted = !votes.has(vote);
        if (voted) votes.add(vote);
        else votes.delete(vote);
        item.voteCount += voted ? 1 : -1;
        return { voted, voteCount: item.voteCount };
      },
      deleteRewardSuggestion: async (key: string) => {
        const index = suggestions.findIndex(s => s.id === key);
        if (index >= 0) suggestions.splice(index, 1);
        return { success: true };
      },
    };
    const api = new Proxy(client, {
      get(target, key) {
        if (Object.hasOwn(target, key)) return Reflect.get(target, key);
        return async () => { throw new Error('This action is unavailable in the demo.'); };
      },
    }) as unknown as typeof liveApi;
    return { user, api, getUser: () => user, getToken: () => 'demo', preview: true };
  };
}
