import type { AccessStatus, AttemptStatus, Difficulty } from '../types/domain';

export function formatDateTimeVi(isoString: string | null | undefined): string {
  if (!isoString) {
    return '—';
  }
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return '—';
  }
  return new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function formatDateVi(isoString: string | null | undefined): string {
  if (!isoString) {
    return '—';
  }
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return '—';
  }
  return new Intl.DateTimeFormat('vi-VN', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date);
}

export function getAccessStatusLabel(status: AccessStatus): string {
  switch (status) {
    case 'active':
      return 'Đang hoạt động';
    case 'pending':
      return 'Chờ duyệt';
    case 'blocked':
      return 'Bị khóa';
  }
}

export function getAttemptStatusLabel(status: AttemptStatus): string {
  return status === 'submitted' ? 'Đã nộp' : 'Đang làm';
}

export function formatDifficultyLabel(difficulty: Difficulty): string {
  switch (difficulty) {
    case 'easy':
      return 'Dễ (Easy)';
    case 'medium':
      return 'Trung bình (Medium)';
    case 'hard':
      return 'Khó (Hard)';
  }
}
