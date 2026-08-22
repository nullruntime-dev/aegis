import { nanoid } from 'nanoid';
import { getStore, Group } from '../config/store.js';

export type { Group } from '../config/store.js';

export async function createGroup(name: string, parentId?: string): Promise<Group> {
  const store = getStore();

  const group: Group = {
    id: nanoid(),
    name,
    parentId,
  };

  store.data.groups.push(group);
  await store.write();
  return group;
}

export async function updateGroup(id: string, updates: Partial<Omit<Group, 'id'>>): Promise<Group | null> {
  const store = getStore();
  const index = store.data.groups.findIndex((g) => g.id === id);

  if (index === -1) return null;

  Object.assign(store.data.groups[index], updates);
  await store.write();
  return store.data.groups[index];
}

export async function deleteGroup(id: string): Promise<boolean> {
  const store = getStore();
  const index = store.data.groups.findIndex((g) => g.id === id);

  if (index === -1) return false;

  // Move hosts in this group to ungrouped
  store.data.hosts
    .filter((h) => h.groupId === id)
    .forEach((h) => {
      h.groupId = undefined;
    });

  // Move child groups to parent
  const group = store.data.groups[index];
  store.data.groups
    .filter((g) => g.parentId === id)
    .forEach((g) => {
      g.parentId = group.parentId;
    });

  store.data.groups.splice(index, 1);
  await store.write();
  return true;
}

export function getGroup(id: string): Group | undefined {
  const store = getStore();
  return store.data.groups.find((g) => g.id === id);
}

export function getAllGroups(): Group[] {
  const store = getStore();
  return store.data.groups;
}

export function getRootGroups(): Group[] {
  const store = getStore();
  return store.data.groups.filter((g) => !g.parentId);
}

export function getChildGroups(parentId: string): Group[] {
  const store = getStore();
  return store.data.groups.filter((g) => g.parentId === parentId);
}

export interface GroupTree {
  group: Group;
  children: GroupTree[];
}

export function buildGroupTree(): GroupTree[] {
  const groups = getAllGroups();
  const rootGroups = groups.filter((g) => !g.parentId);

  function buildBranch(group: Group): GroupTree {
    const children = groups.filter((g) => g.parentId === group.id);
    return {
      group,
      children: children.map(buildBranch),
    };
  }

  return rootGroups.map(buildBranch);
}
