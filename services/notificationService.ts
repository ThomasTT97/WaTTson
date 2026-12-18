export interface NotificationSettings {
  enabled: boolean;
  scheduledTime: string; // e.g. "07:30"
  lastNotifiedDate?: string;
}

const NOTIF_STORAGE_KEY = 'wattson_notification_settings_v1';

export const getNotificationSettings = (): NotificationSettings => {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') {
    return { enabled: false, scheduledTime: '07:30' };
  }
  try {
    const raw = localStorage.getItem(NOTIF_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        enabled: Boolean(parsed.enabled),
        scheduledTime: typeof parsed.scheduledTime === 'string' ? parsed.scheduledTime : '07:30',
        lastNotifiedDate: parsed.lastNotifiedDate
      };
    }
  } catch {}
  return { enabled: false, scheduledTime: '07:30' };
};

export const saveNotificationSettings = (settings: NotificationSettings) => {
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(NOTIF_STORAGE_KEY, JSON.stringify(settings));
  } catch {}
};

export const requestNotificationPermission = async (): Promise<boolean> => {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    console.warn('Notifications not supported in this environment.');
    return false;
  }

  try {
    if (Notification.permission === 'granted') return true;
    const permission = await Notification.requestPermission();
    return permission === 'granted';
  } catch (err) {
    console.error('Failed to request notification permission:', err);
    return false;
  }
};

const executeShowNotification = (title: string, body: string) => {
  try {
    const options: NotificationOptions = {
      body,
      icon: '/logo.png',
      badge: '/logo.png',
      tag: 'wattson-daily-workout',
      // @ts-ignore
      renotify: true
    };

    if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
      navigator.serviceWorker.ready.then((reg) => {
        reg.showNotification(title, options).catch(() => {
          try {
            new Notification(title, options);
          } catch {
            alert(`${title}\n\n${body}`);
          }
        });
      }).catch(() => {
        try {
          new Notification(title, options);
        } catch {
          alert(`${title}\n\n${body}`);
        }
      });
    } else {
      try {
        new Notification(title, options);
      } catch {
        alert(`${title}\n\n${body}`);
      }
    }
  } catch (err) {
    console.error('Error showing workout notification:', err);
    alert(`${title}\n\n${body}`);
  }
};

export const sendWorkoutNotification = (title: string, body: string) => {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    alert(`${title}\n\n${body}`);
    return;
  }

  if (Notification.permission !== 'granted') {
    Notification.requestPermission().then((perm) => {
      if (perm === 'granted') {
        executeShowNotification(title, body);
      } else {
        alert(`${title}\n\n${body}`);
      }
    }).catch(() => {
      alert(`${title}\n\n${body}`);
    });
    return;
  }

  executeShowNotification(title, body);
};

let notificationTimer: any = null;

export const initNotificationScheduler = (
  getTodayWorkoutSummary: () => { title: string; description: string; duration: number; intensity: string } | null
) => {
  if (typeof window === 'undefined') return;

  if (notificationTimer) {
    clearInterval(notificationTimer);
    notificationTimer = null;
  }

  const checkAndNotify = () => {
    const settings = getNotificationSettings();
    if (!settings.enabled) return;

    const now = new Date();
    const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

    if (settings.lastNotifiedDate === todayStr) return;

    const [targetHourStr, targetMinStr] = settings.scheduledTime.split(':');
    const targetHour = parseInt(targetHourStr || '7', 10);
    const targetMin = parseInt(targetMinStr || '30', 10);

    const currentHour = now.getHours();
    const currentMin = now.getMinutes();

    // Trigger if within 2 minutes of scheduled time
    if (currentHour === targetHour && Math.abs(currentMin - targetMin) <= 2) {
      const workout = getTodayWorkoutSummary();
      const title = workout ? `🚴 Today: ${workout.title}` : `🚴 waTTson Daily Coaching`;
      const body = workout
        ? `${workout.duration}m · ${workout.intensity} Intensity. ${workout.description}`
        : `Your daily coaching plan is ready. Open waTTson to check today's session!`;

      sendWorkoutNotification(title, body);

      settings.lastNotifiedDate = todayStr;
      saveNotificationSettings(settings);
    }
  };

  // Check every 45 seconds
  notificationTimer = setInterval(checkAndNotify, 45000);
  checkAndNotify();
};
