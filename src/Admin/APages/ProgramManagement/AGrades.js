import React from 'react';
import { Outlet } from 'react-router-dom';
import ASubheader from '../../AComponents/ASubheader';
import '../../../GlobalStyle/Global.css';

function AGrades() {
  const gradesTabs = [
    { label: 'Programs & Sections', path: '/portal/academics/programs&sections' },
    { label: 'Courses', path: '/portal/academics/courses' }
  ];
  return (
    <div className="InnerContainer">
      <ASubheader tabs={gradesTabs} />
      <Outlet />
    </div>
  );
}

export default AGrades;