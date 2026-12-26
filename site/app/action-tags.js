/* Action tags for the Actions page: the kind of work (on page, off page, technical),
   a priority, who usually does it, the size of the job and one line of proof.
   Everything is worked out from what the action and its saved finding already hold;
   nothing here is guessed by AI and nothing is saved. */
(function () {
  'use strict';
  const CB = window.CB = window.CB || {};

  const KINDS = [['on_page', 'On page'], ['off_page', 'Off page'], ['technical', 'Technical'], ['general', 'Other']];
  const CHANNEL_KIND = {technical: 'technical', off_page: 'off_page', answers: 'on_page', search: 'on_page'};
  // Sample findings carry their source in the id, e.g. "sample/publisher/timeout.com".
  const SAMPLE_KIND = {publisher: 'off_page', site: 'technical', search: 'on_page', q: 'on_page'};
  const SERIOUS = new Set(['error', 'fail', 'failed', 'critical', 'high']);
  const OPEN = new Set(['open', 'in_progress', 'approved']);
  const MANY_ANSWERS = 5;
  const ANSWER_CHANNELS = new Set(['answers', 'off_page']);

  const text = value => String(value == null ? '' : value).trim();

  function kindOf(action, finding) {
    if (finding && CHANNEL_KIND[finding.channel]) return CHANNEL_KIND[finding.channel];
    if (text(action.technical_check) || /^audit\//.test(text(action.finding_id))) return 'technical';
    if (text(action.after_title) || text(action.after_description)) return 'on_page';
    const sample = /^sample\/([a-z_]+)/.exec(text(action.finding_id));
    if (sample && SAMPLE_KIND[sample[1]]) return SAMPLE_KIND[sample[1]];
    if (sample) return 'on_page';
    return 'general';
  }

  // High: overdue, a serious site problem, or many AI answers behind it.
  // Medium: there is saved proof. Low: nothing saved explains why it matters yet.
  function priorityOf(action, finding, today) {
    if (!OPEN.has(action.status || 'open')) return null;
    if (action.due_date && today && action.due_date < today) return {key: 'high', label: 'High', why: 'Past its due date'};
    if (finding && SERIOUS.has(text(finding.severity).toLowerCase())) return {key: 'high', label: 'High', why: 'Serious site problem'};
    // Only answer findings count AI answers; a search finding's number is impressions.
    if (finding && ANSWER_CHANNELS.has(finding.channel) && Number(finding.observations) >= MANY_ANSWERS) {
      return {key: 'high', label: 'High', why: finding.observations + ' saved answers behind it'};
    }
    if (finding || text(action.evidence)) return {key: 'medium', label: 'Medium', why: 'Saved reason'};
    return {key: 'low', label: 'Low', why: 'No saved reason yet'};
  }

  function workOf(action, kind) {
    if (kind === 'technical') {
      return {who: 'Developer', size: text(action.technical_check) === 'http_status' ? 'Medium job' : 'Small job'};
    }
    if (kind === 'off_page') return {who: 'You (outreach)', size: 'Medium job'};
    if (kind === 'on_page') {
      const copyOnly = text(action.after_title) || text(action.after_description);
      return {who: 'Writer', size: copyOnly ? 'Small job' : 'Bigger job'};
    }
    return {who: action.owner ? text(action.owner) : 'Anyone', size: null};
  }

  function evidenceOf(action, finding) {
    return text(action.evidence) || text(action.rationale) || (finding && text(finding.coverage)) ||
      text(action.acceptance_condition) || '';
  }

  CB.actionTags = {
    KINDS,
    describe(action, finding, today) {
      const kind = kindOf(action || {}, finding || null);
      const work = workOf(action || {}, kind);
      return {kind, kindLabel: KINDS.find(([key]) => key === kind)[1],
        priority: priorityOf(action || {}, finding || null, today || ''),
        who: work.who, size: work.size, evidence: evidenceOf(action || {}, finding || null)};
    },
    isOpen: action => OPEN.has((action && action.status) || 'open'),
  };
})();
