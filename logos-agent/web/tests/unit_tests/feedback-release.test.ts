import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { FeedbackChanges } from "../../server/feedback-changes.ts";

test("release approval is owner-only, revision-bound and single use", () => {
  const previous = process.env.LOGOS_FEEDBACK_RELEASE_OWNER;
  const db=new DatabaseSync(":memory:");
  try {
    process.env.LOGOS_FEEDBACK_RELEASE_OWNER="publisher";
    const owner={id:"publisher",admin:true,name:"负责人"};
    const author={id:"author",admin:false,name:"提交者"};
    db.exec("CREATE TABLE feedback(id TEXT PRIMARY KEY, owner TEXT); INSERT INTO feedback VALUES('request','author')");
    const changes=new FeedbackChanges(db);
    changes.queue("request",1);
    assert.equal(changes.get(author,"request").state,"queued");
    assert.throws(()=>changes.get({...author,id:"outsider"},"request"));
    const digest="b".repeat(64);
    const approve={action:"approve",digest};
    assert.throws(()=>changes.decide(owner,"request",approve));
    db.prepare("UPDATE feedback_changes SET state='review',digest=?,patch='change'").run(digest);
    assert.equal(changes.get(author,"request").patch,undefined);
    assert.equal(changes.get(owner,"request").patch,"change");
    assert.throws(()=>changes.decide({...author,admin:true},"request",approve));
    assert.throws(()=>changes.decide(owner,"request",{...approve,digest:"a".repeat(64)}));
    changes.decide(owner,"request",approve);
    assert.equal(changes.get(owner,"request").state,"approved");
    assert.throws(()=>changes.decide(owner,"request",approve));
    db.exec("UPDATE feedback_changes SET state='blocked'");
    changes.decide(owner,"request",{action:"retry"});
    assert.equal(changes.get(owner,"request").digest,"");
    db.prepare("UPDATE feedback_changes SET state='review',digest=?").run(digest);
    changes.decide(owner,"request",{action:"reject",digest});
    assert.equal(changes.get(owner,"request").state,"rejected");
    assert.throws(()=>changes.decide(owner,"request",approve));
  } finally {
    if(previous===undefined) delete process.env.LOGOS_FEEDBACK_RELEASE_OWNER;
    else process.env.LOGOS_FEEDBACK_RELEASE_OWNER=previous;
    db.close();
  }
});
