import { useState, useEffect } from 'react';
import { useFlightSession } from './FlightSession';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from './ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui/table';
import { Badge } from './ui/badge';
import { formatFlight } from './ui/utils';
import { Trophy, Award, TrendingUp } from 'lucide-react';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from './ui/tabs';
import { AttendanceReports } from './AttendanceReports';

interface LeaderboardsData {
  detailedLeaderboard: Array<{ name: string; totalPoints: number; attendancePoints: number; flightPoints: number }>;
  flightLeaderboard: Array<{ flight: string; points: number; attendancePoints: number; flightPoints: number }>;
  recentPoints: Array<any>;
  winningCadet?: { name: string; points: number };
  winningFlight?: { flight: string; points: number };
  winnersCadets?: Array<{ name: string; points: number }>;
  winnersFlights?: Array<{ flight: string; points: number }>;
}

interface LeaderboardsProps {
  canViewAttendanceReports?: boolean;
}

export function Leaderboards({ canViewAttendanceReports = false }: LeaderboardsProps) {
  const { api } = useFlightSession();
  const [data, setData] = useState<LeaderboardsData | null>(null);
  const [expandTies, setExpandTies] = useState(false);
  const [start, setStart] = useState('');
  const [end, setEnd] = useState('');
  const [range, setRange] = useState({ start: '', end: '' });
  const [error, setError] = useState('');

  function apply(from: string, until: string) {
    setStart(from);
    setEnd(until);
    setExpandTies(false);
    setRange({ start: from, end: until });
    setData(null);
    setError('');
  }

  useEffect(() => {
    let current = true;
    let busy = false;
    async function refresh() {
      if (document.hidden || busy) return;
      busy = true;
      try {
        const result = await api.getLeaderboards(range);
        if (!Array.isArray(result.detailedLeaderboard)) throw new Error();
        if (current) {
          setData(result);
          setError('');
        }
      } catch {
        if (current) setError('Couldn’t refresh the leaderboard. Select Apply to retry.');
      } finally {
        busy = false;
      }
    }
    refresh();
    const interval = setInterval(refresh, 120000 + Math.random() * 15000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      current = false;
      clearInterval(interval);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [range]);

  const dateLabel = (value: string) => new Date(value + 'T12:00:00').toLocaleDateString('en-GB');
  return (
    <Tabs defaultValue="points" className="space-y-6">
      <TabsList className={`grid w-full ${!canViewAttendanceReports ? 'grid-cols-1' : 'grid-cols-2'}`}>
        <TabsTrigger value="points">Points Leaderboards</TabsTrigger>
        {canViewAttendanceReports && <TabsTrigger value="attendance">Attendance Reports</TabsTrigger>}
      </TabsList>
      <TabsContent value="points" className="space-y-6">
        <form className="rounded-xl border bg-white p-4 shadow-sm" onSubmit={event => {
          event.preventDefault();
          apply(start, end);
        }}>
          <div className="grid grid-cols-2 items-end gap-3 sm:flex sm:flex-wrap">
            <label className="col-span-2 min-w-0 space-y-1 text-sm min-[420px]:col-span-1">From
              <Input type="date" value={start} max={end || undefined} onChange={e => setStart(e.target.value)} />
            </label>
            <label className="col-span-2 min-w-0 space-y-1 text-sm min-[420px]:col-span-1">To
              <Input type="date" value={end} min={start || undefined} onChange={e => setEnd(e.target.value)} />
            </label>
            <Button type="submit">Apply</Button>
            <Button type="button" variant="outline" onClick={() => apply('', '')}>All time</Button>
          </div>
          <p className="mt-3 text-sm text-slate-600" aria-live="polite">
            {!range.start && !range.end ? 'Showing all time' :
              [range.start && 'From ' + dateLabel(range.start), range.end && 'Up to and including ' + dateLabel(range.end)].filter(Boolean).join(' · ')}
          </p>
        </form>
        {error && <p role="alert">{error}</p>}
        {!data && !error && <p role="status">Loading leaderboards…</p>}
        {data && <>
        {/* Winners Cards */}
        <div className="grid gap-4 md:grid-cols-2">
          <Card className="border-yellow-200 bg-gradient-to-br from-yellow-50 to-white">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Trophy className="size-6 text-yellow-600" />
                {data.winnersFlights && data.winnersFlights.length > 1 ? 'Joint Winning Flights' : 'Winning Flight'}
              </CardTitle>
            </CardHeader>
            <CardContent>
              {data.winnersFlights && data.winnersFlights.length > 0 ? (
                <div className="space-y-3">
                  <div className="flex flex-wrap gap-2">
                    {data.winnersFlights.map((f: any) => (
                      <Badge key={f.flight} variant="default" className="text-lg font-bold px-3 py-1 bg-yellow-600">
                        {formatFlight(f.flight)}
                      </Badge>
                    ))}
                  </div>
                  <p className="text-2xl font-semibold text-yellow-800">{data.winnersFlights[0].points} points</p>
                </div>
              ) : data.winningFlight ? (
                <div>
                  <p className="text-4xl font-extrabold text-yellow-900">{formatFlight(data.winningFlight.flight)}</p>
                  <p className="text-2xl font-semibold text-yellow-800">{data.winningFlight.points} points</p>
                </div>
              ) : (
                <p className="text-gray-500">No data yet</p>
              )}
            </CardContent>
          </Card>
          <Card className="border-blue-200 bg-gradient-to-br from-blue-50 to-white">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Award className="size-6 text-blue-600" />
                {data.winnersCadets && data.winnersCadets.length > 1 ? 'Joint Winning Cadets' : 'Winning Cadet'}
              </CardTitle>
            </CardHeader>
            <CardContent>
              {data.winnersCadets && data.winnersCadets.length > 0 ? (
                <div className="space-y-3">
                  <div className="flex flex-wrap gap-2">
                    {data.winnersCadets.slice(0, expandTies ? undefined : 4).map(c => (
                      <Badge key={c.name} variant="default" className="text-lg font-bold px-3 py-1">
                        {c.name}
                      </Badge>
                    ))}
                  </div>
                  {data.winnersCadets.length > 4 && (
                    <button className="text-sm font-medium text-blue-800 underline" aria-expanded={expandTies}
                      onClick={() => setExpandTies(open => !open)}>
                      {expandTies ? 'Show fewer names' : `Show all ${data.winnersCadets.length} joint winners`}
                    </button>
                  )}
                  <p className="text-2xl font-semibold text-blue-800">{data.winnersCadets[0].points} points</p>
                </div>
              ) : data.winningCadet ? (
                <div>
                  <p className="text-4xl font-extrabold text-blue-900">{data.winningCadet.name}</p>
                  <p className="text-2xl font-semibold text-blue-800">{data.winningCadet.points} points</p>
                </div>
              ) : (
                <p className="text-gray-500">No data yet</p>
              )}
            </CardContent>
          </Card>
        </div>
        {/* Leaderboard Tables */}
        <div className="grid gap-6 lg:grid-cols-2">
          {/* Flight Leaderboard */}
          <Card>
            <CardHeader>
              <CardTitle>Flight Leaderboard</CardTitle>
              <CardDescription>Total points by flight</CardDescription>
            </CardHeader>
            <CardContent>
              {data.flightLeaderboard && data.flightLeaderboard.length > 0 ? (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-16">Rank</TableHead>
                      <TableHead>Flight</TableHead>
                      <TableHead className="text-right">Points</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.flightLeaderboard.map(entry => (
                      <TableRow key={entry.flight}>
                        <TableCell className="font-medium">
                          {entry.points === data.flightLeaderboard[0].points && (
                            <Trophy className="inline size-4 text-yellow-600 mr-1" />
                          )}
                          #{data.flightLeaderboard.findIndex(row => row.points === entry.points) + 1}
                        </TableCell>
                        <TableCell className="whitespace-normal font-medium">
                          {formatFlight(entry.flight)}
                          <div className="mt-1 text-xs font-normal text-slate-600">
                            <span className="inline-block text-blue-800">{entry.flightPoints} award pts</span>
                            {' · '}<span className="inline-block text-teal-800">{entry.attendancePoints} attendance pts</span>
                          </div>
                        </TableCell>
                        <TableCell className="text-right">
                          <Badge variant={entry.points === data.flightLeaderboard[0].points ? 'default' : 'secondary'}>
                            {entry.points}
                          </Badge>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              ) : (
                <div className="text-center py-8 text-gray-500">No flight points in this period</div>
              )}
            </CardContent>
          </Card>
          {/* Cadet Leaderboard */}
          <Card>
            <CardHeader>
              <CardTitle>Cadet Leaderboard</CardTitle>
              <CardDescription>Top 10 cadets by total points</CardDescription>
            </CardHeader>
            <CardContent>
              {data.detailedLeaderboard && data.detailedLeaderboard.length > 0 ? (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-16">Rank</TableHead>
                      <TableHead>Cadet</TableHead>
                      <TableHead className="text-right">Points</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {data.detailedLeaderboard.slice(0, 10).map(entry => (
                      <TableRow key={entry.name}>
                        <TableCell className="font-medium">
                          {entry.totalPoints === data.detailedLeaderboard[0].totalPoints && (
                            <Award className="inline size-4 text-blue-600 mr-1" />
                          )}
                          #{data.detailedLeaderboard.findIndex(row => row.totalPoints === entry.totalPoints) + 1}
                        </TableCell>
                        <TableCell className="whitespace-normal font-medium">
                          {entry.name}
                          <div className="mt-1 text-xs font-normal text-slate-600">
                            <span className="inline-block text-blue-800">{entry.flightPoints} award pts</span>
                            {' · '}<span className="inline-block text-teal-800">{entry.attendancePoints} attendance pts</span>
                          </div>
                        </TableCell>
                        <TableCell className="text-right">
                          <Badge variant={entry.totalPoints === data.detailedLeaderboard[0].totalPoints ? 'default' : 'secondary'}>
                            {entry.totalPoints}
                          </Badge>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              ) : (
                <div className="text-center py-8 text-gray-500">No cadet points in this period</div>
              )}
            </CardContent>
          </Card>
        </div>
        {/* Recent Points (excluding attendance) */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <TrendingUp className="size-5" />
              Recent Activity
            </CardTitle>
            <CardDescription>Latest point awards (excluding attendance)</CardDescription>
          </CardHeader>
          <CardContent>
            {data.recentPoints && data.recentPoints.length > 0 ? (
              <div className="space-y-3">
                {data.recentPoints.map((point: any) => (
                  <div key={point.id} className="flex items-start justify-between p-3 bg-gray-50 rounded-lg border">
                    <div className="flex-1">
                      <div className="flex items-center gap-2 mb-1">
                        <span className="font-medium">{point.cadetName}</span>
                        <Badge variant="outline" className="text-xs">{formatFlight(point.flight)}</Badge>
                        <Badge variant="outline" className="text-xs">{point.type}</Badge>
                      </div>
                      <p className="text-sm text-gray-600">{point.reason}</p>
                      <p className="text-xs text-gray-500 mt-1">
                        {new Date(point.date).toLocaleDateString('en-GB')} • {point.givenBy}
                      </p>
                    </div>
                    <Badge variant={point.points >= 0 ? 'default' : 'destructive'} className="ml-4">
                      {point.points >= 0 ? '+' : ''}{point.points}
                    </Badge>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-center py-8 text-gray-500">No recent activity</div>
            )}
          </CardContent>
        </Card>
        </>}
      </TabsContent>
      {canViewAttendanceReports && (
        <TabsContent value="attendance">
          <AttendanceReports />
        </TabsContent>
      )}
    </Tabs>
  );
}