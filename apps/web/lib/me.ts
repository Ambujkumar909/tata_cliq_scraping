'use client';
import { useEffect, useState } from 'react';
import { auth, type Me } from './auth';

let shared: Promise<Me> | null = null;
/** Forgets the user: called when someone signs in or out without a page load. */
export const forgetMe = () => { shared = null; };
/** The signed-in user, fetched once per page load and shared. */
export function useMe() {
  const [me, setMe] = useState<Me | null>(null);
  useEffect(() => {
    let live = true;
    (shared ??= auth.me()).then((m) => { if (live) setMe(m); }).catch(() => { shared = null; });
    return () => { live = false; };
  }, []);
  return me;
}
export const canDo = (me: Me | null, permission: string) => Boolean(me?.permissions.includes(permission));
