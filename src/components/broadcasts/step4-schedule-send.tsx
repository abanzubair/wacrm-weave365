'use client';

import { useEffect, useMemo, useState } from 'react';
import { countAudience, type AudienceConfig } from '@/lib/broadcast-audience';
import { phoneCountryOptions } from '@/lib/contacts/phone-country';
import { createClient } from '@/lib/supabase/client';
import { MessageTemplate } from '@/types';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { ArrowLeft, CalendarClock, Loader2, Save, Send, Users } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';

interface Step4Props {
  name: string;
  onNameChange: (name: string) => void;
  template: MessageTemplate;
  audience: AudienceConfig;
  onSend: () => void;
  onSchedule: (scheduledAtIso: string) => void;
  onSaveDraft?: () => void;
  onBack: () => void;
  isProcessing: boolean;
  progress: number;
}

function toLocalDateTimeInput(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function Step4ScheduleSend({
  name,
  onNameChange,
  template,
  audience,
  onSend,
  onSchedule,
  onSaveDraft,
  onBack,
  isProcessing,
  progress,
}: Step4Props) {
  const t = useTranslations('Broadcasts.wizard');
  const locale = useLocale();
  const [showConfirm, setShowConfirm] = useState(false);
  const [estimatedReach, setEstimatedReach] = useState<number>(0);
  const [loadingReach, setLoadingReach] = useState(true);
  const [sendMode, setSendMode] = useState<'now' | 'schedule'>('now');
  const [scheduledLocal, setScheduledLocal] = useState<string>(() => {
    const d = new Date(Date.now() + 60 * 60 * 1000);
    d.setSeconds(0, 0);
    return toLocalDateTimeInput(d);
  });

  useEffect(() => {
    async function calculateReach() {
      setLoadingReach(true);
      try {
        setEstimatedReach((await countAudience(createClient(), audience)) ?? 0);
      } catch {
        setEstimatedReach(0);
      } finally {
        setLoadingReach(false);
      }
    }

    calculateReach();
  }, [audience]);

  const parsedScheduled = useMemo(() => {
    if (sendMode !== 'schedule' || !scheduledLocal) return null;
    const d = new Date(scheduledLocal);
    return Number.isNaN(d.getTime()) ? null : d;
  }, [sendMode, scheduledLocal]);

  const scheduleError = useMemo(() => {
    if (sendMode !== 'schedule') return null;
    if (!scheduledLocal || !parsedScheduled) return t('scheduleSend.scheduleInvalid');
    if (parsedScheduled.getTime() <= Date.now()) {
      return t('scheduleSend.schedulePast');
    }
    return null;
  }, [sendMode, scheduledLocal, parsedScheduled, t]);

  const minDateTime = toLocalDateTimeInput(new Date(Date.now() + 60 * 1000));
  const canSubmit =
    Boolean(name.trim()) &&
    !isProcessing &&
    (sendMode === 'now' || (parsedScheduled !== null && scheduleError === null));

  const audienceLabel =
    audience.type === 'all'
      ? t('scheduleSend.audienceAll')
      : audience.type === 'tags'
        ? t('scheduleSend.audienceTags')
        : audience.type === 'csv'
          ? t('scheduleSend.audienceCsv')
          : t('scheduleSend.audienceField');

  const countryLabel = audience.countryCode
    ? phoneCountryOptions(locale).find(
        (option) => option.callingCode === audience.countryCode,
      )?.label
    : undefined;

  const formattedSchedule = parsedScheduled
    ? parsedScheduled.toLocaleString(locale)
    : '';

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold text-foreground">{t('scheduleSend.title')}</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {t('scheduleSend.subtitle')}
        </p>
      </div>

      {/* Broadcast Name */}
      <div>
        <label className="mb-1.5 block text-sm font-medium text-foreground">{t('scheduleSend.broadcastName')}</label>
        <Input
          value={name}
          onChange={(e) => onNameChange(e.target.value)}
          placeholder={t('scheduleSend.broadcastNamePlaceholder')}
          className="border-border bg-muted text-foreground placeholder:text-muted-foreground"
        />
      </div>

      {/* Delivery timing */}
      <div className="space-y-3 rounded-xl border border-border bg-card/50 p-4">
        <p className="text-sm font-medium text-foreground">{t('scheduleSend.timingLabel')}</p>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setSendMode('now')}
            className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium transition-colors ${
              sendMode === 'now'
                ? 'border-primary bg-primary/10 text-primary'
                : 'border-border bg-muted/40 text-muted-foreground hover:bg-muted'
            }`}
          >
            <Send className="h-4 w-4" />
            {t('scheduleSend.modeNow')}
          </button>
          <button
            type="button"
            onClick={() => setSendMode('schedule')}
            className={`flex items-center justify-center gap-2 rounded-lg border px-3 py-2 text-sm font-medium transition-colors ${
              sendMode === 'schedule'
                ? 'border-primary bg-primary/10 text-primary'
                : 'border-border bg-muted/40 text-muted-foreground hover:bg-muted'
            }`}
          >
            <CalendarClock className="h-4 w-4" />
            {t('scheduleSend.modeSchedule')}
          </button>
        </div>

        {sendMode === 'schedule' && (
          <div className="space-y-1.5 pt-1">
            <label
              htmlFor="broadcast-schedule-at"
              className="block text-xs font-medium text-muted-foreground"
            >
              {t('scheduleSend.scheduleDateTime')}
            </label>
            <Input
              id="broadcast-schedule-at"
              type="datetime-local"
              value={scheduledLocal}
              min={minDateTime}
              onChange={(e) => setScheduledLocal(e.target.value)}
              className="border-border bg-muted text-foreground"
            />
            {scheduleError ? (
              <p className="text-xs text-red-400">{scheduleError}</p>
            ) : (
              <p className="text-xs text-muted-foreground">
                {t('scheduleSend.scheduleTimezoneHint', { time: formattedSchedule })}
              </p>
            )}
          </div>
        )}
      </div>

      {/* Summary Card */}
      <div className="space-y-3 rounded-xl border border-border bg-card/50 p-4">
        <p className="text-sm font-medium text-foreground">{t('scheduleSend.summary')}</p>
        <div className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <p className="text-xs text-muted-foreground">{t('scheduleSend.template')}</p>
            <p className="text-foreground">{template.name}</p>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">{t('scheduleSend.audience')}</p>
            <p className="text-foreground">{audienceLabel}</p>
            {countryLabel && (
              <p className="text-xs text-muted-foreground">{countryLabel}</p>
            )}
          </div>
          <div>
            <p className="text-xs text-muted-foreground">{t('scheduleSend.estimatedReach')}</p>
            <div className="flex items-center gap-1.5">
              {loadingReach ? (
                <Loader2 className="h-3 w-3 animate-spin text-primary" />
              ) : (
                <>
                  <Users className="h-3.5 w-3.5 text-primary" />
                  <p className="font-medium text-foreground">{estimatedReach.toLocaleString()}</p>
                </>
              )}
            </div>
          </div>
          <div>
            <p className="text-xs text-muted-foreground">{t('scheduleSend.language')}</p>
            <p className="text-foreground">{template.language ?? 'en_US'}</p>
          </div>
          {sendMode === 'schedule' && parsedScheduled && !scheduleError && (
            <div className="col-span-2">
              <p className="text-xs text-muted-foreground">{t('scheduleSend.scheduledFor')}</p>
              <p className="font-medium text-foreground">{formattedSchedule}</p>
            </div>
          )}
        </div>
      </div>

      {/* Processing overlay */}
      {isProcessing && (
        <div className="rounded-xl border border-primary/20 bg-primary/5 p-4">
          <div className="mb-2 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin text-primary" />
              <p className="text-sm font-medium text-foreground">
                {sendMode === 'schedule'
                  ? t('scheduleSend.scheduling')
                  : t('scheduleSend.sending')}
              </p>
            </div>
            <span className="text-xs font-medium text-primary">{progress}%</span>
          </div>
          <div className="h-1.5 w-full rounded-full bg-muted">
            <div
              className="h-1.5 rounded-full bg-primary transition-all duration-300"
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">
        <Button
          variant="outline"
          onClick={onBack}
          disabled={isProcessing}
          className="border-border text-muted-foreground"
        >
          <ArrowLeft className="h-4 w-4" />
          {t('back')}
        </Button>

        <div className="flex items-center gap-2">
          {onSaveDraft && (
            <Button
              variant="outline"
              onClick={onSaveDraft}
              disabled={!name.trim() || isProcessing}
              className="border-border text-muted-foreground hover:bg-muted disabled:opacity-50"
            >
              <Save className="h-4 w-4" />
              {t('scheduleSend.saveDraft')}
            </Button>
          )}

          <Dialog open={showConfirm} onOpenChange={setShowConfirm}>
            <DialogTrigger
              render={
                <Button
                  disabled={!canSubmit}
                  className="bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
                />
              }
            >
              {sendMode === 'schedule' ? (
                <>
                  <CalendarClock className="h-4 w-4" />
                  {t('scheduleSend.scheduleButton')}
                </>
              ) : (
                <>
                  <Send className="h-4 w-4" />
                  {t('scheduleSend.sendNow')}
                </>
              )}
            </DialogTrigger>
            <DialogContent className="border-border bg-popover sm:max-w-md">
              <DialogHeader>
                <DialogTitle className="text-popover-foreground">
                  {sendMode === 'schedule'
                    ? t('scheduleSend.confirmScheduleTitle')
                    : t('scheduleSend.confirmTitle')}
                </DialogTitle>
                <DialogDescription className="text-muted-foreground">
                  {sendMode === 'schedule'
                    ? t.rich('scheduleSend.confirmScheduleDesc', {
                        count: estimatedReach,
                        template: template.name,
                        time: formattedSchedule,
                        b: (chunks) => (
                          <span className="font-medium text-popover-foreground">{chunks}</span>
                        ),
                      })
                    : t.rich('scheduleSend.confirmDesc', {
                        count: estimatedReach,
                        template: template.name,
                        b: (chunks) => (
                          <span className="font-medium text-popover-foreground">{chunks}</span>
                        ),
                      })}
                </DialogDescription>
              </DialogHeader>
              <DialogFooter>
                <Button
                  variant="outline"
                  onClick={() => setShowConfirm(false)}
                  className="border-border text-muted-foreground"
                >
                  {t('cancel')}
                </Button>
                <Button
                  onClick={() => {
                    setShowConfirm(false);
                    if (sendMode === 'schedule' && parsedScheduled) {
                      onSchedule(parsedScheduled.toISOString());
                    } else {
                      onSend();
                    }
                  }}
                  className="bg-primary text-primary-foreground hover:bg-primary/90"
                >
                  {sendMode === 'schedule' ? (
                    <>
                      <CalendarClock className="h-4 w-4" />
                      {t('scheduleSend.scheduleButton')}
                    </>
                  ) : (
                    <>
                      <Send className="h-4 w-4" />
                      {t('scheduleSend.sendNow')}
                    </>
                  )}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      </div>
    </div>
  );
}
