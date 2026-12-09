import {AutonomousForumTopicList} from '@components/autonomousDialogList/forumTopics';


// * a bot's topics: a forum's list, whose events it shares, that never hides a migrated topic
export class AutonomousBotforumTopicList extends AutonomousForumTopicList {
  constructor(args: ConstructorParameters<typeof AutonomousForumTopicList>[0]) {
    super(args);

    this.skipMigrated = true;
  }
}
