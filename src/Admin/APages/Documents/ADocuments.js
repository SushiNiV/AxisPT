import React from 'react';
import { Outlet } from 'react-router-dom';
import ASubheader from '../../AComponents/ASubheader';
import '../../../GlobalStyle/Global.css';

function ADocuments() {
  const documentTabs = [
    { label: 'Student Form', path: '/portal/documents/student-form' },
    { label: 'Term Grade', path: '/portal/documents/term-grade' },
    { label: 'Course Curriculum', path: '/portal/documents/course-curriculum' },
  ];
  return (
    <div className="InnerContainer">
      <ASubheader tabs={documentTabs} />
      <Outlet />
    </div>
  );
}

export default ADocuments;