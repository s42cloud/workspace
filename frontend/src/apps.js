const ISTATES = {
  PENDING_INSTALL: 'pending_install',
  PENDING_CLONE: 'pending_clone',
  PENDING_CONFIGURE: 'pending_configure',
  PENDING_UNINSTALL: 'pending_uninstall',
  PENDING_RESTORE: 'pending_restore',
  PENDING_IMPORT: 'pending_import',
  PENDING_UPDATE: 'pending_update',
  PENDING_BACKUP: 'pending_backup',
  PENDING_RECREATE_CONTAINER: 'pending_recreate_container',
  PENDING_LOCATION_CHANGE: 'pending_location_change',
  PENDING_SERVICES_CHANGE: 'pending_services_change',
  PENDING_DATA_DIR_MIGRATION: 'pending_data_dir_migration',
  PENDING_RESIZE: 'pending_resize',
  PENDING_DEBUG: 'pending_debug',
  PENDING_START: 'pending_start',
  PENDING_STOP: 'pending_stop',
  PENDING_RESTART: 'pending_restart',
  ERROR: 'error',
  INSTALLED: 'installed'
};

const HSTATES = {
  HEALTHY: 'healthy'
};

const RSTATES = {
  RUNNING: 'running',
  STOPPED: 'stopped'
};

const APP_TYPES = {
  APP: 'app',
  LINK: 'link'
};

export function appName(app) {
  return app.name || app.label || app.manifest?.title || app.fqdn || app.id;
}

export function installationStateLabel(app) {
  if (!app) return '';

  const waiting = app.progress === 0 ? ' (Queued)' : '';

  switch (app.installationState) {
    case ISTATES.PENDING_INSTALL:
      return 'Installing' + waiting;
    case ISTATES.PENDING_CLONE:
      return 'Cloning' + waiting;
    case ISTATES.PENDING_LOCATION_CHANGE:
    case ISTATES.PENDING_CONFIGURE:
    case ISTATES.PENDING_RECREATE_CONTAINER:
    case ISTATES.PENDING_SERVICES_CHANGE:
    case ISTATES.PENDING_DEBUG:
      return 'Configuring' + waiting;
    case ISTATES.PENDING_RESIZE:
      return 'Resizing' + waiting;
    case ISTATES.PENDING_DATA_DIR_MIGRATION:
      return 'Migrating data' + waiting;
    case ISTATES.PENDING_UNINSTALL: return 'Uninstalling' + waiting;
    case ISTATES.PENDING_RESTORE: return 'Restoring' + waiting;
    case ISTATES.PENDING_IMPORT: return 'Importing' + waiting;
    case ISTATES.PENDING_UPDATE: return 'Updating' + waiting;
    case ISTATES.PENDING_BACKUP: return 'Backing up' + waiting;
    case ISTATES.PENDING_START: return 'Starting' + waiting;
    case ISTATES.PENDING_STOP: return 'Stopping' + waiting;
    case ISTATES.PENDING_RESTART: return 'Restarting' + waiting;
    case ISTATES.ERROR: {
      if (app.error && app.error.message === 'ETRYAGAIN') return 'DNS Error';
      return 'Error';
    }
    case ISTATES.INSTALLED: {
      if (app.debugMode) {
        return 'Paused (recovery mode)';
      } else if (app.runState === RSTATES.RUNNING) {
        if (!app.health) return 'Starting...';
        if (app.type === APP_TYPES.LINK) return '';
        if (app.health === HSTATES.HEALTHY) return 'Running';
        return 'Not responding';
      } else if (app.runState === RSTATES.STOPPED) {
        return 'Stopped';
      } else {
        return app.runState;
      }
    }
    default: return app.installationState;
  }
}

export function isAppTaskActive(app) {
  if (!app || !app.taskId) return false;
  return !String(app.taskType || '').startsWith('appBackup_');
}

export function isAppStopped(app) {
  return !!app && app.runState === RSTATES.STOPPED;
}
