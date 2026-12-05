/* Memakai token dari App.css */

.dashboard-layout {
  display: flex;
  min-height: 100vh;
  background: var(--background-page);
}

/* ---------- Sidebar ---------- */
.sidebar {
  position: sticky;
  top: 0;
  align-self: flex-start;
  width: 232px;
  height: 100vh;
  flex-shrink: 0;
  display: flex;
  flex-direction: column;
  padding: 16px 12px;
  background: var(--background-card);
  border-right: 1px solid var(--border-color-light);
}

.sidebar-header {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 4px 8px 16px;
  margin-bottom: 12px;
  border-bottom: 1px solid var(--border-color-light);
}

.sidebar-logo {
  width: 32px;
  height: 32px;
  border-radius: 6px;
}

.logo {
  font-size: 15px;
  font-weight: 700;
  line-height: 1.15;
}

.logo small {
  display: block;
  font-size: 11px;
  font-weight: 500;
  color: var(--text-secondary);
}

.sidebar-nav {
  display: flex;
  flex-direction: column;
  gap: 2px;
  flex-grow: 1;
}

.nav-link {
  position: relative;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  border-radius: var(--border-radius-md);
  color: var(--text-secondary);
  font-weight: 500;
  text-decoration: none;
  transition: background-color var(--transition-fast), color var(--transition-fast);
}

.nav-link:hover {
  background: var(--background-hover);
  color: var(--text-primary);
}

.nav-link.active {
  background: var(--tint-btn);
  color: var(--primary-color);
  font-weight: 600;
}

/* Penanda aktif: garis merah di tepi kiri */
.nav-link.active::before {
  content: "";
  position: absolute;
  left: -12px;
  top: 8px;
  bottom: 8px;
  width: 3px;
  border-radius: 0 3px 3px 0;
  background: var(--primary-color);
}

.nav-link.active svg {
  stroke: var(--primary-color);
}

.sidebar-footer {
  margin-top: auto;
  padding-top: 12px;
  border-top: 1px solid var(--border-color-light);
}

.logout-button {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  padding: 10px 12px;
  border: none;
  border-radius: var(--border-radius-md);
  background: transparent;
  color: var(--text-secondary);
  font: inherit;
  font-weight: 500;
  text-align: left;
  cursor: pointer;
}

.logout-button:hover {
  background: var(--tint-btn);
  color: var(--primary-color);
}

.logout-button:hover svg {
  stroke: var(--primary-color);
}

/* ---------- Konten ---------- */
.main-content {
  flex-grow: 1;
  min-width: 0;
}

/* Layar sempit: sidebar jadi bar atas */
@media (max-width: 860px) {
  .dashboard-layout {
    flex-direction: column;
  }
  .sidebar {
    position: static;
    width: 100%;
    height: auto;
    flex-direction: row;
    align-items: center;
    gap: 8px;
    padding: 8px 12px;
    border-right: none;
    border-bottom: 1px solid var(--border-color-light);
  }
  .sidebar-header {
    padding: 0;
    margin: 0;
    border: none;
  }
  .sidebar-nav {
    flex-direction: row;
    overflow-x: auto;
  }
  .nav-link span {
    display: none;
  }
  .nav-link.active::before {
    display: none;
  }
  .sidebar-footer {
    margin: 0;
    padding: 0;
    border: none;
  }
  .logout-button span {
    display: none;
  }
}