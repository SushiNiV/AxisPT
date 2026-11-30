import React, { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { BiBell, BiUserCircle, BiMenu } from 'react-icons/bi';
import ProfileDrawer from '../../Components/ProfileDrawer'; 
import '../../GlobalStyle/Global.css';
import '../../GlobalStyle/GlobalHeader.css';

function AHeader({ user, onMenuClick }) {
  const [isProfileOpen, setIsProfileOpen] = useState(false); 
  const profilePic = user?.profileUrl;
  const location = useLocation();

  const getHeaderTitle = () => {
    const path = location.pathname;
    if (path.startsWith('/portal/dashboard')) return 'Dashboard';
    if (path.startsWith('/portal/student-management')) return 'Student Management';
    if (path.startsWith('/portal/academics')) return 'Program Management';
    if (path.startsWith('/portal/documents')) return 'Documents';
    if (path.startsWith('/portal/access-control')) return 'Access Control';
    if (path.startsWith('/portal/history')) return 'History';
    if (path.startsWith('/portal/archive')) return 'Archive';
    if (path.startsWith('/settings')) return 'Settings';
    return 'Administrator';
  };

  return (
    <div className="HeaderContainer">
      <button className="MobileMenuBtn" aria-label="Open menu" onClick={onMenuClick}>
        <BiMenu />
      </button>
      
      <div className="HeaderLeft">
        <span className="HeaderTitle">{getHeaderTitle()}</span>
        <p className="SubHeaderTitle">
          Our Lady of Fatima University &middot; College of Physical Therapy
        </p>
      </div>
      
      <div className="HeaderRight">
        <div className="notificationBtn">
          <BiBell className="HeaderIcon" />
        </div>
        
        <button
          type="button"
          className="profileBtn"
          onClick={() => setIsProfileOpen(true)}
          aria-label="Open profile"
        >
          {user && profilePic ? (
            <img src={profilePic} alt="Profile" className="profilePic" />
          ) : (
            <BiUserCircle className="HeaderIcon profileIconPlaceholder" />
          )}
        </button>
      </div>

      <ProfileDrawer
        isOpen={isProfileOpen}
        onClose={() => setIsProfileOpen(false)}
        user={user}
      />
    </div>
  );
}

export default AHeader;