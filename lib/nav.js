'use strict';

// Only destinations that exist in the roadmap. Paths for later tasks
// (Browse: Task 8, Write: Task 5) return 404 until built.
// The last item shows the login state: "Sign in" when signed out, "Account" when signed in.
const items = [
  { key: 'nav.home', href: '/', icon: 'home', match: (p) => p === '/' },
  { key: 'nav.browse', href: '/categories', icon: 'browse', match: (p) => p.startsWith('/categories') },
  { key: 'nav.write', href: '/write', icon: 'pen', match: (p) => p.startsWith('/write') },
];

const accountItem = { key: 'nav.account', href: '/account', icon: 'user', match: (p) => p.startsWith('/account') };
const signInItem = { key: 'nav.signIn', href: '/login', icon: 'user', match: (p) => p.startsWith('/login') || p.startsWith('/register') };

const signedInNav = Object.freeze([...items, accountItem]);
const signedOutNav = Object.freeze([...items, signInItem]);

function navItemsFor(user) {
  return user ? signedInNav : signedOutNav;
}

module.exports = { navItemsFor };
