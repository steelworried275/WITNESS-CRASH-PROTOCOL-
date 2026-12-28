import type { IncidentApi } from '../incidentApi.ts';
import type { ClaimRequest, IncidentTicket, Observation } from '../types.ts';

type Options = {
  countdownMs?: number;
  /** Échéance maximale quand l'IA signale un occupant sans réaction. */
  escalatedMs?: number;
  latencyMs?: number;
  now?: () => number;
};

/**
 * Faux serveur en mémoire, fidèle aux règles du contrat `IncidentApi`.
 * À remplacer par l'implémentation Supabase du membre 4.
 */
export class MockIncidentApi implements IncidentApi {
  private readonly incidents = new Map<string, IncidentTicket>();
  /** Déclarations reçues, pour vérifier ce que l'application envoie. */
  readonly claims = new Map<string, ClaimRequest>();
  private readonly countdownMs: number;
  private readonly escalatedMs: number;
  private readonly latencyMs: number;
  private readonly now: () => number;
  /** Simule une coupure réseau quand il vaut `true`. */
  offline = false;

  constructor(options: Options = {}) {
    this.countdownMs = options.countdownMs ?? 30_000;
    this.escalatedMs = options.escalatedMs ?? 10_000;
    this.latencyMs = options.latencyMs ?? 150;
    this.now = options.now ?? Date.now;
  }

  private async network() {
    if (this.latencyMs > 0) await new Promise(done => setTimeout(done, this.latencyMs));
    if (this.offline) throw new Error('Serveur injoignable.');
  }

  /** Envoie l'alerte quand l'échéance est passée, comme la tâche planifiée du serveur. */
  private settle(id: string): IncidentTicket {
    const ticket = this.incidents.get(id);
    if (!ticket) throw new Error('Incident inconnu.');
    const now = this.now();
    if (ticket.status === 'countdown' && ticket.deadlineAt !== undefined && now >= ticket.deadlineAt) {
      ticket.status = 'alert_sent';
      ticket.alertSentAt = ticket.deadlineAt;
    }
    return { ...ticket, serverNow: now };
  }

  async reportIncident({ incidentId, collision }: Parameters<IncidentApi['reportIncident']>[0]) {
    await this.network();
    if (!this.incidents.has(incidentId)) {
      const now = this.now();
      this.incidents.set(incidentId, {
        id: incidentId,
        severity: collision.severity,
        status: collision.severity === 'severe' ? 'countdown' : 'awaiting_driver',
        priority: 'normal',
        deadlineAt: collision.severity === 'severe' ? now + this.countdownMs : undefined,
        serverNow: now,
      });
    }
    return this.settle(incidentId);
  }

  async getIncident(incidentId: string) {
    await this.network();
    return this.settle(incidentId);
  }

  async cancelIncident(incidentId: string) {
    await this.network();
    const current = this.settle(incidentId);
    if (current.status === 'alert_sent') throw new Error('L’alerte a déjà été envoyée.');
    const ticket = this.incidents.get(incidentId)!;
    if (ticket.status === 'countdown') ticket.status = 'cancelled';
    return this.settle(incidentId);
  }

  async escalateIncident(incidentId: string, observation: Observation) {
    await this.network();
    this.settle(incidentId);
    const ticket = this.incidents.get(incidentId)!;
    if (ticket.status === 'countdown' && observation.unresponsive && ticket.deadlineAt !== undefined) {
      ticket.deadlineAt = Math.min(ticket.deadlineAt, this.now() + this.escalatedMs);
      ticket.priority = 'high';
    }
    return this.settle(incidentId);
  }

  async submitClaim(incidentId: string, claim: ClaimRequest) {
    await this.network();
    this.settle(incidentId);
    const ticket = this.incidents.get(incidentId)!;
    if (ticket.status === 'countdown') throw new Error('Le compte à rebours est encore en cours.');
    ticket.status = 'claim_sent';
    this.claims.set(incidentId, claim);
    return this.settle(incidentId);
  }

  async dismissIncident(incidentId: string) {
    await this.network();
    this.settle(incidentId);
    const ticket = this.incidents.get(incidentId)!;
    if (ticket.status === 'awaiting_driver') ticket.status = 'dismissed';
    return this.settle(incidentId);
  }

  resolveUploadTarget = async () => null;

  /** Serveur fictif : rien n'est envoyé. */
  readonly live = false;
}
