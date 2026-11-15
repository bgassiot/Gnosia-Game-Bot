export interface GameMethods {
  announce(content: string): Promise<void>;
  assignGameRole(): Promise<void>;
  assignSkills(): void;
  checkVictory(): Promise<boolean>;
  cleanup(): Promise<void>;
  createPrivateChannels(): Promise<void>;
  initializeSkills(): void;
  recordAliveCount(turn: number): void;
  recordPhase(turn: number, phaseName: string): void;
  resolveDayVote(): Promise<void>;
  resolveNightActions(): Promise<void>;
  sendGameSummary(): Promise<void>;
  sendRoleMessages(): Promise<void>;
  setupGnosiaChannel(): Promise<void>;
  startTurnSummary(turn: number): void;
}
