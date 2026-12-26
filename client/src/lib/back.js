/** The page above this one, or null on the home page. Fixed rather than browser history,
    so Back never lands on a form that was just saved or outside the site. */
export function backFrom(pathname, state) {
  if (pathname === '/') return null;
  if (pathname === '/login' || pathname === '/signup') return state?.from || '/';
  const edit = pathname.match(/^\/operate\/([^/]+)\/edit\/?$/);
  return edit ? `/operate/${edit[1]}` : '/';
}

/** Where logging in leads: back to the page it was asked from, unless that page is only for admins. */
export function landingFor(user, from = '/') {
  return from.startsWith('/operate') && user.role !== 'admin' ? '/' : from;
}
