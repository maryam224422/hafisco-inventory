let current = null;

export function setSession(user) {
  current = user;
}

export function session() {
  return current;
}

export function canViewCosts(user = current) {
  return user?.role === 'admin' || user?.role === 'manager';
}
