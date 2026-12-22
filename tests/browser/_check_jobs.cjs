'use strict';
// The saved check receipts as connector/work_check_jobs.py keeps them (its own rules are tested in
// tests/test_check_jobs.py). One instance is one Apify account; every tab or device in a test shares it.
module.exports = function checkJobs(now = () => Date.now()) {
  const records = new Map();
  const empty = {revision: 0, job: null, closed: [], at: 0};
  const record = project => records.get(project) || empty;
  const shown = r => ({job: r.job && structuredClone(r.job), revision: r.revision, age_s: r.job ? Math.floor((now() - r.at) / 1000) : null});
  const reason = (r, at) => !r.job ? (r.closed.includes(at) ? 'finished' : 'changed') : r.job.at === at ? 'changed' : 'other_job';
  function write(project, job, closed) {
    records.set(project, {revision: record(project).revision + 1, job, closed, at: now()});
    return shown(record(project));
  }
  const operations = {
    check_job_get: project => shown(record(project)),
    check_job_save(project, {job, expected_revision}) {
      const current = record(project);
      const same = current.job && current.job.at === job.at;
      if ((current.job && !(same && expected_revision === current.revision)) || (!current.job && current.closed.includes(job.at))) {
        return {saved: false, reason: reason(current, job.at), ...shown(current)};
      }
      if (same) for (const [n, id] of current.job.runs.entries()) if (job.runs[n] !== id) throw new Error('a recorded run was dropped');
      return {saved: true, ...write(project, structuredClone(job), current.closed)};
    },
    check_job_clear(project, {at, expected_revision}) {
      const current = record(project);
      if (!current.job && current.closed.includes(at)) return {cleared: true, ...shown(current)};
      if ((current.job && current.job.at !== at) || expected_revision !== current.revision) {
        return {cleared: false, reason: reason(current, at), ...shown(current)};
      }
      return {cleared: true, ...write(project, null, [...current.closed, at])};
    }
  };
  return {
    record, operations,
    run(project, operation, data) { return operations[operation](project, JSON.parse(JSON.stringify(data || {}))); },
    // For tests that answer raw requests: the reply for a receipt operation, or null for any other tool.
    answer(body) {
      const a = body && body.tool === 'project_work' ? body.arguments : null;
      if (!a || !operations[a.operation]) return null;
      return {project: a.project, operation: a.operation, result: this.run(a.project, a.operation, a.data)};
    }
  };
};
