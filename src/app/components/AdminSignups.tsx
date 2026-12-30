import { useEffect, useRef, useState } from 'react';
import { api } from '../../utils/api';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from './ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui/table';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select';
import { Checkbox } from './ui/checkbox';
import { formatFlight } from './ui/utils';
import { toast } from 'sonner';
import { Copy, KeyRound, UserPlus, Trash2, Pencil, Shield } from 'lucide-react';
import { PERMISSION_ACTION_META, PERMISSION_TAB_META, sanitizePermissionOverrides, ROLE_PERMISSION_DEFAULTS } from '../../utils/permissions';
import type { EffectivePermissions } from '../../utils/permissions';
import { AdminSafeguardDialog } from './AdminSafeguardDialog';
import { clearAdminSafeguardToken } from '../../utils/adminSafeguard';

interface AdminSignupsProps {
  accessToken: string;
  currentUserId: string;
  currentUserRole: string;
}

const ROLE_DISPLAY_NAMES: Record<string, string> = {
  snco: 'Flight Point Lead',
  pointgiver: 'Point Giver',
  staff: 'Staff',
  cadet: 'Cadet',
  presentation: 'Presentation',
};

interface CadetEntry {
  id: string;
  name: string;
  flight: string;
  rank?: string;
}

interface UserAccount {
  id: string;
  email: string;
  name: string;
  role: string;
  permissions?: any;
  username: string;
  cadetId?: string;
  createdBy?: string;
  createdAt?: string;
}

interface CreatedCredentials {
  username: string;
  password: string;
  name: string;
  role: string;
  flight: string;
}

export default function AdminSignups({ accessToken, currentUserId, currentUserRole }: AdminSignupsProps) {
  const [loading, setLoading] = useState(true);
  const [users, setUsers] = useState<UserAccount[]>([]);
  const [cadets, setCadets] = useState<CadetEntry[]>([]);
  const [fetchError, setFetchError] = useState<string | null>(null);

  // Create account state
  const [selectedCadetId, setSelectedCadetId] = useState('');
  const [selectedRole, setSelectedRole] = useState('cadet');
  const [creating, setCreating] = useState(false);
  const [credentials, setCredentials] = useState<CreatedCredentials | null>(null);

  // Reset password state
  const [resetCredentials, setResetCredentials] = useState<{ username: string; password: string; name: string } | null>(null);
  const [resettingId, setResettingId] = useState<string | null>(null);

  // Role change state
  const [roleSelections, setRoleSelections] = useState<Record<string, string>>({});
  const [editingPermissionsId, setEditingPermissionsId] = useState<string | null>(null);
  const [permissionSelections, setPermissionSelections] = useState<Record<string, any>>({});

  // Role defaults state
  const [roleDefaultsData, setRoleDefaultsData] = useState<Record<string, EffectivePermissions>>({});
  const [selectedRoleDefault, setSelectedRoleDefault] = useState<string>('snco');
  const [roleDefaultEdits, setRoleDefaultEdits] = useState<Record<string, EffectivePermissions>>({});
  const [savingRoleDefault, setSavingRoleDefault] = useState(false);

  // Search filters
  const [accountSearch, setAccountSearch] = useState('');
  const [cadetSearch, setCadetSearch] = useState('');

  // Edit username state
  const [editingUsernameId, setEditingUsernameId] = useState<string | null>(null);
  const [editUsernameValue, setEditUsernameValue] = useState('');
  const [savingUsername, setSavingUsername] = useState(false);
  const [safeguardDialogOpen, setSafeguardDialogOpen] = useState(false);
  const [safeguardTitle, setSafeguardTitle] = useState('Admin Verification Required');
  const [safeguardDescription, setSafeguardDescription] = useState('Enter your authenticator code or long backup code to continue.');
  const pendingSafeguardAction = useRef<null | (() => Promise<void>)>(null);

  // Generate username preview (mirrors server logic)
  function generateUsernamePreview(name: string): string {
    return name
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9\s.-]/g, '')
      .replace(/\s+/g, '.')
      .replace(/\.{2,}/g, '.')
      .replace(/^\.+|\.+$/g, '')
      .slice(0, 30);
  }

  const fetchData = async () => {
    setLoading(true);
    setFetchError(null);
    try {
      const [cadetsRes, usersRes] = await Promise.all([
        api.getCadets(),
        api.getUsers(),
      ]);

      const cadetList: CadetEntry[] = Array.isArray(cadetsRes) ? cadetsRes : [];
      setCadets(cadetList);

      const userList: UserAccount[] = (usersRes.users || []).map((u: any) => ({
        id: u.id,
        email: u.email,
        name: u.name,
        role: u.role,
        permissions: sanitizePermissionOverrides(u.permissions),
        username: u.username || (u.email?.includes('@') ? u.email.split('@')[0] : u.email),
        cadetId: u.cadetId,
        createdBy: u.createdBy,
        createdAt: u.createdAt,
      }));
      setUsers(userList);
    } catch (e: any) {
      setFetchError(String(e));
      setCadets([]);
      setUsers([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
    fetchRoleDefaults();
  }, []);

  const fetchRoleDefaults = async () => {
    try {
      const res = await api.getRoleDefaults();
      if (res && !res.error) {
        setRoleDefaultsData(res);
        // Deep-clone for edits
        const edits: Record<string, EffectivePermissions> = {};
        for (const [role, perms] of Object.entries(res as Record<string, EffectivePermissions>)) {
          edits[role] = { tabs: { ...perms.tabs }, actions: { ...perms.actions } };
        }
        setRoleDefaultEdits(edits);
      }
    } catch {
      // silently fail — defaults still viewable from hardcoded fallback
    }
  };

  const openSafeguardDialog = (title: string, description: string, action: () => Promise<void>) => {
    clearAdminSafeguardToken();
    pendingSafeguardAction.current = action;
    setSafeguardTitle(title);
    setSafeguardDescription(description);
    setSafeguardDialogOpen(true);
  };

  const handleRoleDefaultToggle = (role: string, group: 'tabs' | 'actions', key: string, value: boolean) => {
    setRoleDefaultEdits(prev => ({
      ...prev,
      [role]: {
        ...prev[role],
        [group]: { ...(prev[role]?.[group] || {}), [key]: value },
      },
    }));
  };

  const handleSaveRoleDefault = async (role: string) => {
    openSafeguardDialog(
      'Protect Default Role Access',
      `Enter your authenticator code or long backup code to change the default permissions for ${ROLE_DISPLAY_NAMES[role] || role}.`,
      async () => {
        setSavingRoleDefault(true);
        try {
          const edits = roleDefaultEdits[role];
          if (!edits) { toast.error('No edits to save'); return; }
          const res = await api.updateRoleDefaults(role, edits);
          if (res?.error) { toast.error(res.error); return; }
          toast.success(`Default access for ${ROLE_DISPLAY_NAMES[role] || role} updated`);
          await fetchRoleDefaults();
        } catch (e: any) {
          toast.error('Failed to save: ' + String(e));
        } finally {
          setSavingRoleDefault(false);
          clearAdminSafeguardToken();
        }
      },
    );
  };

  const handleResetRoleDefault = (role: string) => {
    const builtin = ROLE_PERMISSION_DEFAULTS[role];
    if (!builtin) return;
    setRoleDefaultEdits(prev => ({
      ...prev,
      [role]: { tabs: { ...builtin.tabs }, actions: { ...builtin.actions } },
    }));
    toast.info('Reset to built-in defaults — click Save to apply');
  };

  // Get cadets that don't already have accounts
  const cadetIdsWithAccounts = new Set(users.map(u => u.cadetId).filter(Boolean));
  const availableCadets = cadets.filter(c => !cadetIdsWithAccounts.has(c.id));

  // Group available cadets by flight
  const flightGroups: Record<string, CadetEntry[]> = {};
  for (const c of availableCadets) {
    const key = c.flight || 'unknown';
    if (!flightGroups[key]) flightGroups[key] = [];
    flightGroups[key].push(c);
  }
  const flightOrder = ['1', '2', '3', '4', 'hq', 'unknown'];
  const sortedFlights = Object.keys(flightGroups).sort((a, b) => {
    const ai = flightOrder.indexOf(a);
    const bi = flightOrder.indexOf(b);
    return (ai === -1 ? 999 : ai) - (bi === -1 ? 999 : bi);
  });

  const handleCadetSelect = (cadetId: string) => {
    setSelectedCadetId(cadetId);
    setCredentials(null);
    const cadet = cadets.find(c => c.id === cadetId);
    if (cadet) {
      setSelectedRole(cadet.flight === 'hq' ? 'staff' : 'cadet');
    }
  };

  const handleCreateAccount = async () => {
    if (!selectedCadetId) {
      toast.error('Select a cadet first');
      return;
    }
    setCreating(true);
    setCredentials(null);
    try {
      const res = await api.createAccount({ cadetId: selectedCadetId, role: selectedRole });
      if (res.error) {
        toast.error(res.error + (res.username ? ` (existing username: ${res.username})` : ''));
        return;
      }
      const acct = res.account;
      setCredentials({
        username: acct.username,
        password: acct.password,
        name: acct.name,
        role: acct.role,
        flight: acct.flight,
      });
      toast.success(`Account created for ${acct.name}`);
      setSelectedCadetId('');
      fetchData();
    } catch (e: any) {
      toast.error('Failed to create account: ' + String(e));
    } finally {
      clearAdminSafeguardToken();
      setCreating(false);
    }
  };

  const handleResetPassword = async (userId: string) => {
    const user = users.find((entry) => entry.id === userId);
    openSafeguardDialog(
      'Reset Account Password',
      `Enter your authenticator code or long backup code to generate a new password for ${user?.name || 'this account'}.`,
      async () => {
        setResettingId(userId);
        setResetCredentials(null);
        try {
          const res = await api.resetAccountPassword(userId);
          if (res.error) {
            toast.error(res.error);
            return;
          }
          setResetCredentials({
            username: res.username,
            password: res.password,
            name: res.name,
          });
          toast.success(`Password reset for ${res.name}`);
        } catch (e: any) {
          toast.error('Failed to reset password: ' + String(e));
        } finally {
          setResettingId(null);
          clearAdminSafeguardToken();
        }
      },
    );
  };

  const handleDeleteUser = async (userId: string, userName: string) => {
    if (!confirm(`Delete account for "${userName}"? This cannot be undone.`)) return;
    openSafeguardDialog(
      'Delete Account',
      `Enter your authenticator code or long backup code to permanently delete ${userName}'s account.`,
      async () => {
        try {
          const res = await api.deleteUser(userId);
          if (res.error) {
            toast.error(res.error);
            return;
          }
          toast.success(`Account deleted for ${userName}`);
          fetchData();
        } catch (e: any) {
          toast.error('Failed to delete account: ' + String(e));
        } finally {
          clearAdminSafeguardToken();
        }
      },
    );
  };

  const handleChangeRole = async (userId: string) => {
    const newRole = roleSelections[userId];
    if (!newRole) return;
    const user = users.find((entry) => entry.id === userId);
    openSafeguardDialog(
      'Change Account Role',
      `Enter your authenticator code or long backup code to change ${user?.name || 'this account'} to ${ROLE_DISPLAY_NAMES[newRole] || newRole}.`,
      async () => {
        try {
          const res = await api.updateUserRole(userId, newRole);
          if (res?.error) throw new Error(res.error);
          toast.success('Role updated');
          fetchData();
        } catch (e: any) {
          toast.error('Failed to update role: ' + String(e));
        } finally {
          clearAdminSafeguardToken();
        }
      },
    );
  };

  const openPermissionsEditor = (user: UserAccount) => {
    setEditingPermissionsId(user.id);
    setPermissionSelections(prev => ({
      ...prev,
      [user.id]: sanitizePermissionOverrides(user.permissions || {}),
    }));
  };

  const setPermissionFlag = (
    userId: string,
    group: 'tabs' | 'actions',
    key: string,
    value: boolean,
  ) => {
    setPermissionSelections(prev => {
      const current = sanitizePermissionOverrides(prev[userId] || {});
      const nextGroup = { ...(current[group] || {}), [key]: value };
      return {
        ...prev,
        [userId]: {
          ...current,
          [group]: nextGroup,
        },
      };
    });
  };

  const handleSavePermissions = async (userId: string) => {
    const user = users.find((entry) => entry.id === userId);
    openSafeguardDialog(
      'Update Account Access',
      `Enter your authenticator code or long backup code to update the access overrides for ${user?.name || 'this account'}.`,
      async () => {
        try {
          const payload = sanitizePermissionOverrides(permissionSelections[userId] || {});
          const res = await api.updateUserPermissions(userId, payload);
          if (res?.error) {
            toast.error(res.error);
            return;
          }
          toast.success('Access permissions updated');
          setEditingPermissionsId(null);
          fetchData();
        } catch (e: any) {
          toast.error('Failed to update access: ' + String(e));
        } finally {
          clearAdminSafeguardToken();
        }
      },
    );
  };

  const handleChangeUsername = async (userId: string) => {
    const newUsername = editUsernameValue.trim().toLowerCase()
      .replace(/[^a-z0-9.\-]/g, '')
      .replace(/\.{2,}/g, '.')
      .replace(/^\.+|\.+$/g, '')
      .slice(0, 30);
    if (!newUsername) {
      toast.error('Invalid username');
      return;
    }
    const user = users.find((entry) => entry.id === userId);
    openSafeguardDialog(
      'Change Username',
      `Enter your authenticator code or long backup code to change the login username for ${user?.name || 'this account'}.`,
      async () => {
        setSavingUsername(true);
        try {
          const res = await api.updateUsername(userId, newUsername);
          if (res?.error) {
            toast.error(res.error);
            return;
          }
          toast.success('Username updated');
          setEditingUsernameId(null);
          setEditUsernameValue('');
          fetchData();
        } catch (e: any) {
          toast.error('Failed to update username: ' + String(e));
        } finally {
          setSavingUsername(false);
          clearAdminSafeguardToken();
        }
      },
    );
  };

  const copyToClipboard = (text: string, label: string) => {
    navigator.clipboard.writeText(text).then(() => {
      toast.success(`${label} copied`);
    }).catch(() => {
      toast.error('Failed to copy');
    });
  };

  const filteredUsers = users.filter(u => {
    if (!accountSearch) return true;
    const search = accountSearch.toLowerCase();
    return u.name.toLowerCase().includes(search) ||
           u.username.toLowerCase().includes(search) ||
           u.role.toLowerCase().includes(search);
  });

  const editingUser = users.find(u => u.id === editingPermissionsId) || null;
  const editingPermissionValue = editingPermissionsId ? sanitizePermissionOverrides(permissionSelections[editingPermissionsId] || editingUser?.permissions || {}) : { tabs: {}, actions: {} };

  return (
    <div className="space-y-6">
      <AdminSafeguardDialog
        open={safeguardDialogOpen}
        onOpenChange={(open) => {
          setSafeguardDialogOpen(open);
          if (!open) {
            pendingSafeguardAction.current = null;
            clearAdminSafeguardToken();
          }
        }}
        title={safeguardTitle}
        description={safeguardDescription}
        onVerified={async () => {
          const action = pendingSafeguardAction.current;
          pendingSafeguardAction.current = null;
          if (action) {
            await action();
          }
        }}
      />

      {/* Create Account */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <UserPlus className="h-5 w-5" />
            Create Account
          </CardTitle>
          <CardDescription>Create a new login account for a cadet or staff member</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="md:col-span-2">
                <label className="text-sm font-medium mb-1 block">Select Cadet</label>
                <Select value={selectedCadetId} onValueChange={handleCadetSelect}>
                  <SelectTrigger>
                    <SelectValue placeholder="Choose a cadet…" />
                  </SelectTrigger>
                  <SelectContent>
                    <div className="px-2 pb-2">
                      <Input
                        placeholder="Search cadets…"
                        value={cadetSearch}
                        onChange={(e) => setCadetSearch(e.target.value)}
                        className="h-8 text-sm"
                        onClick={(e) => e.stopPropagation()}
                        onKeyDown={(e) => e.stopPropagation()}
                      />
                    </div>
                    {sortedFlights.map(flight => {
                      const cadetsInFlight = flightGroups[flight]?.filter(c => {
                        if (!cadetSearch) return true;
                        return c.name.toLowerCase().includes(cadetSearch.toLowerCase());
                      }) || [];
                      if (cadetsInFlight.length === 0) return null;
                      return (
                        <div key={flight}>
                          <div className="px-2 py-1.5 text-xs font-semibold text-muted-foreground">
                            {formatFlight(flight)}
                          </div>
                          {cadetsInFlight.map(c => (
                            <SelectItem key={c.id} value={c.id}>
                              {c.rank ? `${c.rank} ` : ''}{c.name}
                            </SelectItem>
                          ))}
                        </div>
                      );
                    })}
                    {availableCadets.length === 0 && (
                      <div className="px-2 py-4 text-sm text-muted-foreground text-center">
                        All cadets already have accounts
                      </div>
                    )}
                  </SelectContent>
                </Select>
              </div>

              <div>
                <label className="text-sm font-medium mb-1 block">Role</label>
                <Select value={selectedRole} onValueChange={setSelectedRole}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="cadet">Cadet</SelectItem>
                    <SelectItem value="pointgiver">Point Giver</SelectItem>
                    <SelectItem value="staff">Staff</SelectItem>
                    <SelectItem value="snco">Flight Point Lead</SelectItem>
                    <SelectItem value="presentation">Presentation</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            {/* Username preview */}
            {selectedCadetId && (() => {
              const cadet = cadets.find(c => c.id === selectedCadetId);
              if (!cadet) return null;
              const preview = generateUsernamePreview(cadet.name);
              return (
                <div className="text-sm text-muted-foreground">
                  Username will be: <code className="font-mono bg-muted px-1.5 py-0.5 rounded text-foreground">{preview || '—'}</code>
                </div>
              );
            })()}

            <Button onClick={() => openSafeguardDialog('Create Account', 'Verify your admin access to create this account.', handleCreateAccount)} disabled={!selectedCadetId || creating}>
              {creating ? 'Creating…' : 'Create Account'}
            </Button>

            {credentials && (
              <div className="border rounded-lg p-4 bg-green-50 dark:bg-green-950 space-y-3">
                <div className="font-semibold text-green-800 dark:text-green-200">
                  Account created for {credentials.name}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <div className="text-xs text-muted-foreground mb-1">Username</div>
                    <div className="flex items-center gap-2">
                      <code className="text-base font-mono bg-white dark:bg-gray-800 px-2 py-1 rounded border">
                        {credentials.username}
                      </code>
                      <Button size="sm" variant="ghost" onClick={() => copyToClipboard(credentials.username, 'Username')}>
                        <Copy className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                  <div>
                    <div className="text-xs text-muted-foreground mb-1">Password</div>
                    <div className="flex items-center gap-2">
                      <code className="text-base font-mono bg-white dark:bg-gray-800 px-2 py-1 rounded border">
                        {credentials.password}
                      </code>
                      <Button size="sm" variant="ghost" onClick={() => copyToClipboard(credentials.password, 'Password')}>
                        <Copy className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                </div>
                <div className="flex gap-2 pt-1">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => copyToClipboard(
                      `Username: ${credentials.username}\nPassword: ${credentials.password}`,
                      'Credentials'
                    )}
                  >
                    <Copy className="h-4 w-4 mr-1" /> Copy Both
                  </Button>
                </div>
                <div className="text-xs text-amber-700 dark:text-amber-300 mt-2 flex items-center gap-1">
                  ⚠ Save these credentials now — the password cannot be viewed again.
                </div>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Reset Password Result */}
      {resetCredentials && (
        <Card className="border-blue-200 bg-blue-50 dark:bg-blue-950">
          <CardContent className="pt-4 space-y-3">
            <div className="font-semibold text-blue-800 dark:text-blue-200">
              New password for {resetCredentials.name}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <div className="text-xs text-muted-foreground mb-1">Username</div>
                <div className="flex items-center gap-2">
                  <code className="text-base font-mono bg-white dark:bg-gray-800 px-2 py-1 rounded border">
                    {resetCredentials.username}
                  </code>
                  <Button size="sm" variant="ghost" onClick={() => copyToClipboard(resetCredentials.username, 'Username')}>
                    <Copy className="h-4 w-4" />
                  </Button>
                </div>
              </div>
              <div>
                <div className="text-xs text-muted-foreground mb-1">New Password</div>
                <div className="flex items-center gap-2">
                  <code className="text-base font-mono bg-white dark:bg-gray-800 px-2 py-1 rounded border">
                    {resetCredentials.password}
                  </code>
                  <Button size="sm" variant="ghost" onClick={() => copyToClipboard(resetCredentials.password, 'Password')}>
                    <Copy className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            </div>
            <div className="flex gap-2">
              <Button
                size="sm"
                variant="outline"
                onClick={() => copyToClipboard(
                  `Username: ${resetCredentials.username}\nPassword: ${resetCredentials.password}`,
                  'Credentials'
                )}
              >
                <Copy className="h-4 w-4 mr-1" /> Copy Both
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setResetCredentials(null)}>Dismiss</Button>
            </div>
            <div className="text-xs text-amber-700 dark:text-amber-300 flex items-center gap-1">
              ⚠ Save this password now — it cannot be viewed again.
            </div>
          </CardContent>
        </Card>
      )}

      {/* Existing Accounts */}
      <Card>
        <CardHeader>
          <CardTitle>Existing Accounts</CardTitle>
          <CardDescription>Manage user accounts, roles, and passwords</CardDescription>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div>Loading…</div>
          ) : fetchError ? (
            <div className="text-red-600">{fetchError}</div>
          ) : users.length === 0 ? (
            <div>No accounts found</div>
          ) : (
            <div className="space-y-4">
              <Input
                placeholder="Search accounts…"
                value={accountSearch}
                onChange={(e) => setAccountSearch(e.target.value)}
                className="max-w-sm"
              />
              <div className="rounded-md border overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Name</TableHead>
                      <TableHead>Username</TableHead>
                      <TableHead>Role</TableHead>
                      <TableHead>Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {filteredUsers.map((u) => (
                      <TableRow key={u.id}>
                        <TableCell className="font-medium">{u.name}</TableCell>
                        <TableCell>
                          {editingUsernameId === u.id ? (
                            <div className="flex items-center gap-1">
                              <Input
                                value={editUsernameValue}
                                onChange={(e) => setEditUsernameValue(e.target.value)}
                                className="h-8 w-[160px] font-mono text-sm"
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') handleChangeUsername(u.id);
                                  if (e.key === 'Escape') { setEditingUsernameId(null); setEditUsernameValue(''); }
                                }}
                                autoFocus
                              />
                              <Button size="sm" onClick={() => handleChangeUsername(u.id)} disabled={savingUsername}>
                                Save
                              </Button>
                              <Button size="sm" variant="ghost" onClick={() => { setEditingUsernameId(null); setEditUsernameValue(''); }}>
                                Cancel
                              </Button>
                            </div>
                          ) : (
                            <div className="flex items-center gap-1">
                              <code className="text-sm font-mono">{u.username}</code>
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-6 w-6 p-0"
                                onClick={() => { setEditingUsernameId(u.id); setEditUsernameValue(u.username); }}
                                title="Edit username"
                              >
                                <Pencil className="h-3 w-3" />
                              </Button>
                            </div>
                          )}
                        </TableCell>
                        <TableCell>
                          <Select
                            value={roleSelections[u.id] || u.role}
                            onValueChange={(v) => setRoleSelections(prev => ({ ...prev, [u.id]: v }))}
                          >
                            <SelectTrigger className="w-[160px]">
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value="cadet">Cadet</SelectItem>
                              <SelectItem value="pointgiver">Point Giver</SelectItem>
                              <SelectItem value="staff">Staff</SelectItem>
                              <SelectItem value="snco">Flight Point Lead</SelectItem>
                              <SelectItem value="presentation">Presentation</SelectItem>
                            </SelectContent>
                          </Select>
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-1">
                            {roleSelections[u.id] && roleSelections[u.id] !== u.role && (
                              <Button size="sm" onClick={() => handleChangeRole(u.id)}>
                                Save
                              </Button>
                            )}
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => handleResetPassword(u.id)}
                              disabled={resettingId === u.id}
                              title="Generate new password"
                            >
                              <KeyRound className="h-4 w-4 mr-1" />
                              {resettingId === u.id ? 'Resetting…' : 'New Password'}
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => openPermissionsEditor(u)}
                              title="Edit tab and action access"
                            >
                              Access
                            </Button>
                            {u.id !== currentUserId && (
                              <Button
                                size="sm"
                                variant="destructive"
                                onClick={() => handleDeleteUser(u.id, u.name)}
                                title="Permanently delete account"
                              >
                                <Trash2 className="h-4 w-4 mr-1" />
                                Delete
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              {editingUser && (
                <div className="rounded-lg border p-4 space-y-4 bg-slate-50/60">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold">Access settings for {editingUser.name}</div>
                      <div className="text-sm text-muted-foreground">Role defaults can be overridden per user.</div>
                    </div>
                    <div className="flex items-center gap-2">
                      <Button size="sm" onClick={() => handleSavePermissions(editingUser.id)}>Save Access</Button>
                      <Button size="sm" variant="ghost" onClick={() => setEditingPermissionsId(null)}>Cancel</Button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <div className="space-y-2">
                      <div className="font-medium text-sm">Visible Tabs</div>
                      <div className="space-y-2 rounded border p-3 bg-white">
                        {PERMISSION_TAB_META.map((item) => (
                          <label key={item.key} className="flex items-center gap-2 text-sm">
                            <Checkbox
                              checked={Boolean(editingPermissionValue.tabs?.[item.key])}
                              onCheckedChange={(checked) => setPermissionFlag(editingUser.id, 'tabs', item.key, Boolean(checked))}
                            />
                            <span>{item.label}</span>
                          </label>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-2">
                      <div className="font-medium text-sm">Actions</div>
                      <div className="space-y-2 rounded border p-3 bg-white">
                        {PERMISSION_ACTION_META.map((item) => (
                          <label key={item.key} className="flex items-center gap-2 text-sm">
                            <Checkbox
                              checked={Boolean(editingPermissionValue.actions?.[item.key])}
                              onCheckedChange={(checked) => setPermissionFlag(editingUser.id, 'actions', item.key, Boolean(checked))}
                            />
                            <span>{item.label}</span>
                          </label>
                        ))}
                      </div>
                    </div>
                  </div>
                </div>
              )}
              <div className="text-sm text-muted-foreground">
                {users.length} account{users.length !== 1 ? 's' : ''} total
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Role Default Permissions */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Shield className="h-5 w-5" />
            Default Role Access
          </CardTitle>
          <CardDescription>
            Set the default permissions for each role. Per-user overrides are applied on top of these.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {/* Role selector tabs */}
          <div className="flex flex-wrap gap-2 mb-4">
            {Object.keys(ROLE_DISPLAY_NAMES).map((role) => (
              <Button
                key={role}
                size="sm"
                variant={selectedRoleDefault === role ? 'default' : 'outline'}
                onClick={() => setSelectedRoleDefault(role)}
              >
                {ROLE_DISPLAY_NAMES[role]}
              </Button>
            ))}
          </div>

          {roleDefaultEdits[selectedRoleDefault] ? (
            <div className="space-y-4">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                <div className="space-y-2">
                  <div className="font-medium text-sm">Visible Tabs</div>
                  <div className="space-y-2 rounded border p-3 bg-white dark:bg-muted/30">
                    {PERMISSION_TAB_META.map((item) => (
                      <label key={item.key} className="flex items-center gap-2 text-sm cursor-pointer">
                        <Checkbox
                          checked={Boolean(roleDefaultEdits[selectedRoleDefault]?.tabs?.[item.key])}
                          onCheckedChange={(checked) =>
                            handleRoleDefaultToggle(selectedRoleDefault, 'tabs', item.key, Boolean(checked))
                          }
                        />
                        <span>{item.label}</span>
                      </label>
                    ))}
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="font-medium text-sm">Actions</div>
                  <div className="space-y-2 rounded border p-3 bg-white dark:bg-muted/30">
                    {PERMISSION_ACTION_META.map((item) => (
                      <label key={item.key} className="flex items-center gap-2 text-sm cursor-pointer">
                        <Checkbox
                          checked={Boolean(roleDefaultEdits[selectedRoleDefault]?.actions?.[item.key])}
                          onCheckedChange={(checked) =>
                            handleRoleDefaultToggle(selectedRoleDefault, 'actions', item.key, Boolean(checked))
                          }
                        />
                        <span>{item.label}</span>
                      </label>
                    ))}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-2 pt-2">
                <Button
                  size="sm"
                  onClick={() => handleSaveRoleDefault(selectedRoleDefault)}
                  disabled={savingRoleDefault}
                >
                  {savingRoleDefault ? 'Saving…' : `Save ${ROLE_DISPLAY_NAMES[selectedRoleDefault]} Defaults`}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => handleResetRoleDefault(selectedRoleDefault)}
                >
                  Reset to Built-in
                </Button>
              </div>

              <p className="text-xs text-muted-foreground">
                Changes take effect for all {ROLE_DISPLAY_NAMES[selectedRoleDefault]} users that don't have individual overrides set.
                Existing per-user overrides remain unaffected.
              </p>
            </div>
          ) : (
            <div className="text-sm text-muted-foreground">Loading role defaults…</div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
