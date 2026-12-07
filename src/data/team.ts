import type { SupabaseClient } from '@supabase/supabase-js';
import { contactFromPayload, type Contact } from '../domain/contact';

export type TeamRole = 'editor' | 'viewer';
type Member = { owner_id: string; member_id: string; role: TeamRole };
export type TeamWorkspace = { id: string; role: 'owner' | TeamRole; exists: boolean; members: Member[] };
export type TeamContact = { contact: Contact; version: number; assignedTo: string | null };
export type TeamEvent = { id: number; action: string; actor_id: string | null; occurred_at: string };

export async function teamOverview(client: SupabaseClient): Promise<{ userId: string; workspaces: TeamWorkspace[] }> {
  const userResult = await client.auth.getUser();
  if (userResult.error) throw userResult.error;
  const userId = userResult.data.user.id;
  const [workspaceResult, memberResult] = await Promise.all([
    client.from('workspaces').select('owner_id').order('owner_id'),
    client.from('workspace_members').select('owner_id,member_id,role').order('member_id'),
  ]);
  if (workspaceResult.error) throw workspaceResult.error;
  if (memberResult.error) throw memberResult.error;
  const owners = workspaceResult.data.map(workspace => workspace.owner_id as string);
  const members = memberResult.data as Member[];
  return { userId, workspaces: [
    { id: userId, role: 'owner', exists: owners.includes(userId), members: members.filter(member => member.owner_id === userId) },
    ...members.filter(member => member.member_id === userId && owners.includes(member.owner_id))
      .map(member => ({ id: member.owner_id, role: member.role, exists: true, members: [] })),
  ] };
}

const pageSize = 30;
export async function teamContacts(client: SupabaseClient, workspaceId: string, after?: string) {
  let query = client.from('contacts').select('id,payload,version,assigned_to')
    .eq('owner_id', workspaceId).eq('deleted', false).order('id').limit(pageSize + 1);
  if (after) query = query.gt('id', after);
  const { data, error } = await query;
  if (error) throw error;
  const page = data.slice(0, pageSize);
  const contacts = page.flatMap<TeamContact>(row => {
    try {
      return [{ contact: contactFromPayload(row.payload, row.id), version: row.version, assignedTo: row.assigned_to }];
    } catch {
      return [];
    }
  });
  return { contacts, unreadable: page.length - contacts.length, next: data.length > pageSize ? page.at(-1)?.id as string : undefined };
}

export async function createTeamWorkspace(client: SupabaseClient): Promise<void> {
  const { error } = await client.rpc('ensure_personal_workspace');
  if (error) throw error;
}

export async function teamActivity(client: SupabaseClient, workspaceId: string): Promise<TeamEvent[]> {
  const { data, error } = await client.from('workspace_activity').select('id,action,actor_id,occurred_at')
    .eq('owner_id', workspaceId).order('id', { ascending: false }).limit(20);
  if (error) throw error;
  return data as TeamEvent[];
}

export async function setTeamMember(client: SupabaseClient, memberId: string, role: TeamRole | null): Promise<void> {
  const { error } = await client.rpc('set_workspace_member', { p_member: memberId, p_role: role });
  if (error) throw error;
}

export async function assignTeamContact(client: SupabaseClient, contactId: string, memberId: string | null): Promise<void> {
  const { data, error } = await client.rpc('assign_workspace_contact', { p_id: contactId, p_member: memberId });
  if (error) throw error;
  if (data !== true) throw new Error('The contact assignment did not change.');
}

export async function saveTeamContact(client: SupabaseClient, workspaceId: string, contact: Contact, version: number): Promise<boolean> {
  const { data, error } = await client.rpc('push_workspace_contact', {
    p_owner: workspaceId, p_id: contact.id, p_payload: contact, p_expected_version: version, p_deleted: false,
  });
  if (error) throw error;
  return Array.isArray(data) && data.length === 1;
}
