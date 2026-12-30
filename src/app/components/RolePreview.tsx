import { useState } from 'react';
import { DashboardView } from './Dashboard';
import { FlightSession } from './FlightSession';
import { createDemoSession, roleNames, type DemoRole } from './demoSession';

export default function RolePreview({ exit }: { exit: () => void }) {
  const [session] = useState(createDemoSession);
  const [role, setRole] = useState<DemoRole>('cadet');
  const view = session(role);
  return (
    <FlightSession.Provider value={view}>
      <aside className="demo-strip" aria-label="Role preview">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-2 px-3 py-2 sm:px-8">
          <span className="mr-auto text-sm font-semibold">Demo · Sample data</span>
          <span className="hidden text-xs md:inline">Switch roles to see your changes. Exit to clear them.</span>
          <select aria-label="Preview role" value={role} onChange={e => {
            setRole(e.target.value as DemoRole);
            window.scrollTo(0, 0);
          }}>
            {Object.entries(roleNames).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
          </select>
          <button onClick={() => { window.scrollTo(0, 0); exit(); }}>Exit demo</button>
        </div>
      </aside>
      <DashboardView key={role} user={view.user} accessToken="demo" onLogout={exit} />
    </FlightSession.Provider>
  );
}
