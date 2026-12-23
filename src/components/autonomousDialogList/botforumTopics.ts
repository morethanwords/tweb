import {AutonomousForumTopicList} from '@components/autonomousDialogList/forumTopics';

export class AutonomousBotforumTopicList extends AutonomousForumTopicList {
  constructor(args: ConstructorParameters<typeof AutonomousForumTopicList>[0]) {
    super(args);

    this.skipMigrated = true;
  }
}
