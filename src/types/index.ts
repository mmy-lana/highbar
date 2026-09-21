export type StorageMode = 'supabase-docker' | 'supabase-cloud' | 'offline-mock';

export interface PollOption {
  readonly id: string;
  readonly pollId: string;
  readonly text: string;
  readonly orderIndex: number;
  readonly voteCount: number;
  readonly colorToken: string;
  readonly createdAt: string;
}

export interface Poll {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly category: string;
  readonly slug: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly expiresAt: string | null;
  readonly isClosed: boolean;
  readonly allowMultiple: boolean;
  readonly maxChoices: number;
  readonly requireAuth: boolean;
  readonly createdBy: string | null;
  readonly totalVotes: number;
}

export interface CalculatedPollOption extends PollOption {
  readonly percentage: number;
  readonly isLeading: boolean;
  readonly deltaFromLeader: number;
}

export interface PollWithResults extends Poll {
  readonly options: readonly CalculatedPollOption[];
  readonly hasUserVoted: boolean;
  readonly userSelectedOptionIds: readonly string[];
}

export interface CastVotePayload {
  readonly pollId: string;
  readonly optionIds: readonly string[];
  readonly voterFingerprint: string;
  readonly userId?: string | null;
}

export interface CreatePollPayload {
  readonly title: string;
  readonly description: string;
  readonly category: string;
  readonly expiresAt: string | null;
  readonly allowMultiple: boolean;
  readonly maxChoices: number;
  readonly options: readonly {
    readonly text: string;
    readonly colorToken: string;
  }[];
}

export interface RealtimePollDeltaEvent {
  readonly eventType: 'INSERT' | 'UPDATE' | 'DELETE';
  readonly table: 'poll_options' | 'polls';
  readonly new: Record<string, unknown>;
  readonly old: Record<string, unknown>;
}

export interface VoterIdentity {
  readonly fingerprint: string;
  readonly clientUuid: string;
  readonly deviceSummary: string;
}
