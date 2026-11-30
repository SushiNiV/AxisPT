import React, { useEffect, useState } from 'react';
import {
  BrowserRouter as Router,
  Routes,
  Route,
  Navigate,
  useNavigate,
  useParams,
  useLocation,
} from 'react-router-dom';
import './utils/api';
import SessionExpired from './Components/SessionExpire';

import ChangePass from './Components/shell/Profile/ChangePass';

import ADashboard from './Admin/APages/Dashboard/ADashboard';
import EDashboard from './Admin/APages/Dashboard/EDashboard';

import AStudentManage from './Admin/APages/StudentManagement/AStudentManage';
import Masterlist from './Admin/APages/StudentManagement/Masterlist';

import AAcademics from './Admin/APages/ProgramManagement/AGrades';
import AProgSec from './Admin/APages/ProgramManagement/AProgSec';
import ACourses from './Admin/APages/ProgramManagement/ACourses';

import ADocuments from './Admin/APages/Documents/ADocuments';
import DocumentsStudentForm from './Admin/APages/Documents/DocumentsStudentForm';
import DocumentsTermGrade from './Admin/APages/Documents/DocumentsTermGrade';
import DocumentsCourseOutline from './Admin/APages/Documents/DocumentsCourseOutline';

import AAccessCtrl from './Admin/APages/AccessControl/AAccessCtrl';
import Manage from './Admin/APages/AccessControl/Manage';
import AcadYear from './Admin/APages/AccessControl/AcadYear';
import Curricula from './Admin/APages/AccessControl/Curricula';

import AHistory from './Admin/APages/AHistory';

import AArchive from './Admin/APages/Archived/AArchive';
import ProtectedRoute from './Components/ProtectedRoute';
import ALayout from './Admin/AComponents/ALayout';

import SignIn from './Components/SignIn/SignIn';
import ForgotPassword from './Components/SignIn/ForgotPassword';
import ResetPassword from './Components/SignIn/ResetPassword';

import SLayout from './Student/SComponents/SLayout';
import SDashboard from './Student/SPages/SDashboard';
import SAcademics from './Student/SPages/SAcademics';
import SProfile from './Student/SPages/SProfile';


// Roles that use the shared staff shell (admin, internal faculty, external faculty).
// The name is kept so the routes below don't change.
const ADMIN_AND_FACULTY = ['admin', 'faculty', 'external'];
const ADMIN_ONLY = ['admin'];
const STUDENT_ONLY = ['student'];

// --- Auth-aware helper for public routes ---
function PublicOnlyRoute({ children }) {
  const token = sessionStorage.getItem('token') || localStorage.getItem('token');
  if (token) {
    const role = sessionStorage.getItem('role') || localStorage.getItem('role');
    if (role === 'student') return <Navigate to="/student/dashboard" replace />;
    return <Navigate to="/portal/dashboard" replace />;
  }
  return children;
}

function RootRedirect() {
  const token = sessionStorage.getItem('token') || localStorage.getItem('token');
  const role = sessionStorage.getItem('role') || localStorage.getItem('role');

  if (!token) return <Navigate to="/signin" replace />;
  if (role === 'student') return <Navigate to="/student/dashboard" replace />;
  return <Navigate to="/portal/dashboard" replace />;
}

function AppContent() {
  const navigate = useNavigate();
  const [showSessionExpired, setShowSessionExpired] = useState(false);

  const logoutHandler = () => {
    sessionStorage.clear();
    localStorage.clear();
    setShowSessionExpired(false);
    navigate('/signin');
  };

  useEffect(() => {
    const handleSessionExpired = () => {
      setShowSessionExpired(true);
    };

    window.addEventListener('sessionExpired', handleSessionExpired);

    return () => {
      window.removeEventListener('sessionExpired', handleSessionExpired);
    };
  }, []);

  function DashboardRoute() {
  const role = sessionStorage.getItem('role') || localStorage.getItem('role');
  return role === 'external' ? <EDashboard /> : <ADashboard />;
}
  return (
    <>
      {showSessionExpired && (
        <SessionExpired onConfirm={logoutHandler} />
      )}
      <Routes>
        {/* Root: token-aware redirect */}
        <Route path="/" element={<RootRedirect />} />

        {/* UNIFIED SIGN-IN */}
        <Route
          path="/signin"
          element={
            <PublicOnlyRoute>
              <SignIn />
            </PublicOnlyRoute>
          }
        />

        {/* PASSWORD RESET (public) */}
        <Route
          path="/forgot-password"
          element={
            <PublicOnlyRoute>
              <ForgotPassword />
            </PublicOnlyRoute>
          }
        />
        {/* Not wrapped in PublicOnlyRoute: an emailed link must work even if a session exists. */}
        <Route path="/reset-password" element={<ResetPassword />} />

        {/* Optional: Add redirects for old sign-in links */}
        <Route path="/admin/signin" element={<Navigate to="/signin" replace />} />
        <Route path="/student/signin" element={<Navigate to="/signin" replace />} />

        {/* AUTHENTICATED AREA */}
        <Route element={<ProtectedRoute />}>

          <Route path="/change-password" element={<ChangePass />} />

          {/* --- STAFF SHELL (admin, faculty, external) --- */}
          <Route element={<ProtectedRoute allowedRoles={ADMIN_AND_FACULTY} />}>
            <Route element={<ALayout />}>

              {/* Dashboard */}
              <Route path="/portal/dashboard" element={<DashboardRoute />} />

              {/* Student Management */}
              <Route
                path="/portal/student-management"
                element={<ProtectedRoute allowedRoles={ADMIN_AND_FACULTY} />}
              >
                <Route element={<AStudentManage />}>
                  <Route index element={<Navigate to="masterlist" replace />} />
                  <Route path="masterlist" element={<Masterlist />} />
                </Route>
              </Route>

              {/* Academics */}
              <Route
                path="/portal/academics"
                element={<ProtectedRoute allowedRoles={ADMIN_AND_FACULTY} />}
              >
                <Route element={<AAcademics />}>
                  <Route index element={<Navigate to="programs&sections" replace />} />
                  <Route path="programs&sections" element={<AProgSec />} />
                  <Route path="courses" element={<ACourses />} />
                </Route>
              </Route>

              {/* Documents */}
              <Route
                path="/portal/documents"
                element={<ProtectedRoute allowedRoles={ADMIN_AND_FACULTY} />}
              >
                <Route element={<ADocuments />}>
                  <Route path="student-form" element={<DocumentsStudentForm />} />
                  <Route path="term-grade" element={<DocumentsTermGrade />} />
                  <Route path="course-curriculum" element={<DocumentsCourseOutline />} />
                </Route>
              </Route>

              {/* Access Control — admin only */}
              <Route
                path="/portal/access-control"
                element={<ProtectedRoute allowedRoles={ADMIN_ONLY} />}
              >
                <Route element={<AAccessCtrl />}>
                  <Route index element={<Navigate to="manage-people" replace />} />
                  <Route path="manage-people" element={<Manage />} />
                  <Route path="academic-year" element={<AcadYear />} />
                  <Route path="curricula" element={<Curricula />} />
                </Route>
              </Route>

              {/* History — admin only */}
              <Route
                path="/portal/history"
                element={<ProtectedRoute allowedRoles={ADMIN_ONLY} />}
              >
                <Route index element={<AHistory />} />
              </Route>

              {/* Archive */}
              <Route
                path="/portal/archive"
                element={<ProtectedRoute allowedRoles={ADMIN_AND_FACULTY} />}
              >
                {/* Unified Archive Page */}
                <Route index element={<AArchive />} />
              </Route>

            </Route>
          </Route>

         {/* --- STUDENT SHELL --- */}
          <Route element={<ProtectedRoute allowedRoles={STUDENT_ONLY} />}>
            <Route element={<SLayout />}>
              <Route path="/student/dashboard" element={<SDashboard />} />
              <Route path="/student/academics" element={<SAcademics />} />
              <Route path="/student/profile" element={<SProfile />} />
            </Route>
          </Route>

        </Route>

      </Routes>
    </>
  );
}

function App() {
  return (
    <Router>
      <AppContent />
    </Router>
  );
}

export default App;