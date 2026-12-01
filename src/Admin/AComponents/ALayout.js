import React from 'react';
import { BiGridAlt, BiUser, BiBookAlt, BiFile, BiShieldQuarter, BiHistory, BiArchive } from 'react-icons/bi';
import AppShell from '../../Components/shell/AppShell';
import AssistantWidget from './Assistant/AssistantWidget';
import cptLogo from '../../assets/cpt-logo.png';

const stored = (key) => sessionStorage.getItem(key) || localStorage.getItem(key);

const NAV = [
  { to: '/portal/dashboard', label: 'Dashboard', icon: BiGridAlt },
  { to: '/portal/student-management/masterlist', match: '/portal/student-management', label: 'Student Management', icon: BiUser },
  { to: '/portal/academics/programs&sections', match: '/portal/academics', label: 'Program Management', icon: BiBookAlt },
  { to: '/portal/documents/student-form', match: '/portal/documents', label: 'Documents', icon: BiFile },
  { to: '/portal/access-control', label: 'Access Control', icon: BiShieldQuarter, adminOnly: true },
  { to: '/portal/history', label: 'History', icon: BiHistory, adminOnly: true },
  { to: '/portal/archive', label: 'Archive', icon: BiArchive },
];

const EXTRA_TITLES = [{ match: '/settings', title: 'Settings' }];

function ALayout() {
  const rawRole = stored('role') || 'admin';
  const roleStr = String(rawRole).toLowerCase();
  const isAdmin = roleStr.includes('admin') || roleStr.includes('superadmin');
  
  // Determine display string
  const isExternal = roleStr.includes('external');
  const portalRoleText = isExternal ? 'External Faculty' : (roleStr.includes('faculty') ? 'Faculty' : 'Administrator');
  const user = {
    name: stored('username') || 'Administrator',
    email: stored('email') || '—',
    role: roleStr,
    profileUrl: stored('profileUrl') || null,
  };

  return (
    <AppShell
      nav={NAV.filter((item) => {
        if (item.adminOnly && !isAdmin) return false;
        if (item.to === '/portal/archive' && isExternal) return false;
        return true;
      })}
      extraTitles={EXTRA_TITLES}
      portalRole={portalRoleText} 
      isExternal={isExternal}
      product="Axis CPT Portal"
      logo={cptLogo}
      subtitle="Our Lady of Fatima University · College of Physical Therapy"
      user={user}
      logoutTo="/signin"
      assistant={<AssistantWidget />}
    />
  );
}

export default ALayout;