'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { Bell, BellRing, CheckCircle2, CircleAlert, Loader2, Smartphone } from 'lucide-react';
import { toast } from 'sonner';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import { useBrowserNotifyPref } from '@/hooks/use-browser-notifications';
import {
  BROWSER_NOTIFY_CHANGE_EVENT,
  getNotificationPermission,
  writeBrowserNotifyPref,
  type BrowserNotifyPermission,
} from '@/lib/notifications/browser-notify';
import {
  isIosSafariNotInstalled,
  isWebPushSupported,
  subscribeDeviceToPush,
  unsubscribeDeviceFromPush,
} from '@/lib/notifications/push-client';

// `Notification.permission` has no change event of its own. Re-read it
// whenever the tab regains focus (the user may have flipped the site
// setting in the browser UI) and whenever our own preference changes
// (right after requestPermission resolves).
function subscribePermission(onChange: () => void): () => void {
  window.addEventListener('focus', onChange);
  document.addEventListener('visibilitychange', onChange);
  window.addEventListener(BROWSER_NOTIFY_CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener('focus', onChange);
    document.removeEventListener('visibilitychange', onChange);
    window.removeEventListener(BROWSER_NOTIFY_CHANGE_EVENT, onChange);
  };
}

const serverPermission = (): BrowserNotifyPermission => 'unsupported';
const noopSubscribe = () => () => {};
const serverFalse = () => false;

/**
 * "Browser notifications" card — device-scoped opt-in for desktop &
 * mobile Web Push alerts about new customer messages (issue #516).
 * Registers `/sw.js` and syncs the device's PushSubscription with the
 * backend so alerts keep arriving even when the browser is closed.
 */
export function BrowserNotificationsCard({ className }: { className?: string }) {
  const t = useTranslations('Settings.browserNotifications');
  const enabled = useBrowserNotifyPref();
  const permission = useSyncExternalStore(
    subscribePermission,
    getNotificationPermission,
    serverPermission,
  );
  const iosNeedsInstall = useSyncExternalStore(
    noopSubscribe,
    isIosSafariNotInstalled,
    serverFalse,
  );
  const [requesting, setRequesting] = useState(false);
  const [pushActive, setPushActive] = useState(false);
  const [sendingTest, setSendingTest] = useState(false);

  const supported = permission !== 'unsupported';
  const checked = enabled && permission === 'granted';

  // Keep the backend PushSubscription synced on devices that already
  // granted permission and opted in earlier.
  useEffect(() => {
    if (!checked || !isWebPushSupported()) return;
    let cancelled = false;

    void (async () => {
      const res = await subscribeDeviceToPush();
      if (!cancelled) setPushActive(res.ok);
    })();

    return () => {
      cancelled = true;
    };
  }, [checked]);

  const enablePush = async () => {
    if (!isWebPushSupported()) return;
    const res = await subscribeDeviceToPush();
    setPushActive(res.ok);
    if (!res.ok) {
      toast.error(t('pushSubscribeFailed'));
    }
  };

  const onToggle = async (next: boolean) => {
    if (!next) {
      setRequesting(true);
      try {
        writeBrowserNotifyPref(false);
        await unsubscribeDeviceFromPush();
        setPushActive(false);
      } finally {
        setRequesting(false);
      }
      return;
    }
    if (permission === 'granted') {
      setRequesting(true);
      try {
        writeBrowserNotifyPref(true);
        await enablePush();
      } finally {
        setRequesting(false);
      }
      return;
    }
    if (permission === 'denied') {
      toast.error(t('statusDenied'), { description: t('deniedHint') });
      return;
    }
    setRequesting(true);
    try {
      const result = await Notification.requestPermission();
      // Also dispatches the change event, which refreshes `permission`.
      writeBrowserNotifyPref(result === 'granted');
      if (result === 'granted') {
        await enablePush();
      } else if (result === 'denied') {
        toast.error(t('permissionDeniedToast'), { description: t('deniedHint') });
      }
    } finally {
      setRequesting(false);
    }
  };

  const showForegroundFallback = () => {
    try {
      new Notification(t('testTitle'), {
        body: t('testBody'),
        icon: '/icons/icon-192.png',
        tag: 'wacrm-test-notification',
      });
    } catch {
      toast.error(t('unsupported'));
    }
  };

  const sendTest = async () => {
    if (!pushActive) {
      showForegroundFallback();
      return;
    }
    setSendingTest(true);
    try {
      const res = await fetch('/api/push/test', { method: 'POST' });
      if (!res.ok) {
        showForegroundFallback();
        return;
      }
      const data = (await res.json()) as { sent?: number };
      if ((data.sent ?? 0) > 0) {
        toast.success(t('testPushSent'));
      } else {
        toast.info(t('testPushNoDevices'));
        showForegroundFallback();
      }
    } catch {
      showForegroundFallback();
    } finally {
      setSendingTest(false);
    }
  };

  const statusKey =
    permission === 'granted'
      ? 'statusGranted'
      : permission === 'denied'
        ? 'statusDenied'
        : 'statusDefault';

  return (
    <Card className={className}>
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-foreground">
          <Bell className="size-4 text-muted-foreground" />
          {t('title')}
        </CardTitle>
        <CardDescription>{t('description')}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {iosNeedsInstall && (
          <p className="flex items-start gap-2 rounded-md border border-blue-500/30 bg-blue-500/10 px-3 py-2 text-xs text-blue-700 dark:text-blue-300">
            <Smartphone className="mt-0.5 size-3.5 shrink-0" />
            <span>{t('iosInstallHint')}</span>
          </p>
        )}

        {!supported ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <CircleAlert className="size-4 shrink-0" />
            {t('unsupported')}
          </p>
        ) : (
          <>
            <div className="flex items-center justify-between gap-4 rounded-md border border-border p-3">
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">
                  {t('toggleLabel')}
                </p>
                <p className="text-xs text-muted-foreground">{t('toggleDesc')}</p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {requesting && (
                  <Loader2 className="size-4 animate-spin text-muted-foreground" />
                )}
                <Switch
                  checked={checked}
                  onCheckedChange={(next) => void onToggle(next)}
                  disabled={requesting || permission === 'denied'}
                  aria-label={t('toggleLabel')}
                />
              </div>
            </div>

            <div className="space-y-1">
              <p className="text-xs text-muted-foreground">{t(statusKey)}</p>
              {checked && pushActive && (
                <p className="flex items-center gap-1.5 text-xs text-emerald-600 dark:text-emerald-400">
                  <CheckCircle2 className="size-3.5 shrink-0" />
                  <span>{t('pushActive')}</span>
                </p>
              )}
            </div>

            {permission === 'denied' && (
              <p className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-700 dark:text-amber-300">
                <CircleAlert className="mt-0.5 size-3.5 shrink-0" />
                <span>{t('deniedHint')}</span>
              </p>
            )}

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void sendTest()}
              disabled={!checked || sendingTest}
            >
              {sendingTest ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <BellRing className="size-4" />
              )}
              {t('sendTest')}
            </Button>
          </>
        )}
      </CardContent>
    </Card>
  );
}
