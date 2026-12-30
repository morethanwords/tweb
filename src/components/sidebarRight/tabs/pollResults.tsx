import {render} from 'solid-js/web';
import {SliderSuperTab} from '@components/slider';
import {i18n} from '@lib/langPack';
import setInnerHTML from '@helpers/dom/setInnerHTML';
import Section from '@components/section';
import {Message, MessageMedia, Poll} from '@layer';
import getPeerId from '@appManagers/utils/peers/getPeerId';
import wrapRichText from '@lib/richTextProcessor/wrapRichText';
import wrapTextWithEntities from '@lib/richTextProcessor/wrapTextWithEntities';
import {Show, untrack} from 'solid-js';
import {createLoadableList, MoreButton} from '@components/sidebarRight/tabs/statistics';
import {formatFullSentTimeRaw} from '@helpers/date';
import {getRoundedPercentsFromResults, sumPollAnswerVoters} from '@components/chat/bubbleParts/pollMessageContent/roundPercents';
import {hotReloadGuard} from '@lib/solidjs/hotReloadGuardProvider';


export default class AppPollResultsTab extends SliderSuperTab {
  public pollId: Poll['id'];
  private dispose: VoidFunction;

  public async init(message: Message.message) {
    this.pollId = (message.media as MessageMedia.messageMediaPoll).poll.id;
    this.container.id = 'poll-results-container';
    this.container.classList.add('chatlist-container');

    const poll = await this.managers.appPollsManager.getPoll(this.pollId);

    this.setTitle(poll.poll.pFlags.quiz ? 'PollResults.Title.Quiz' : 'PollResults.Title.Poll');

    const results = poll.results.results;
    const hasCompleteAnswerCounts =
      !poll.poll.pFlags.multiple_choice &&
      !!results &&
      results.length === poll.poll.answers.length &&
      results.every((r) => typeof(r.voters) === 'number');
    const totalVoters = poll.results.total_voters ?? (hasCompleteAnswerCounts ? sumPollAnswerVoters(results) : undefined);

    this.header.append((
      <div class="sidebar-header__rows">
        {this.title}
        {totalVoters !== undefined && (
          <div class="sidebar-header__subtitle">
            {i18n('Chat.Poll.MembersVoted', [totalVoters])}
          </div>
        )}
      </div>
    ) as HTMLElement);

    const percents = getRoundedPercentsFromResults(poll.results);

    const getSections = () => (poll.results.results || []).map((result, idx) => {
      const voters = result.voters;
      if(!voters) {
        return;
      }

      const answer = poll.poll.answers[idx];

      const answerTitle = document.createElement('div');
      const answerText = wrapTextWithEntities(answer.text);
      const answerTextWrapped = wrapRichText(answerText.text, {entities: answerText.entities, middleware: this.middlewareHelper.get()});
      const answerTextElement = document.createElement('span');
      setInnerHTML(answerTextElement, answerTextWrapped);
      answerTitle.append(answerTextElement, ' — ', Math.round(percents[idx]) + '%');

      const answerPercents = i18n('Chat.Poll.MembersVoted', [voters]);

      const list = hotReloadGuard.appDialogsManager.createChatList();
      list.classList.add('poll-results-voters');

      hotReloadGuard.appDialogsManager.setListClickListener({
        list,
        onFound: () => {
          hotReloadGuard.appSidebarRight.onCloseBtnClick();
        },
        openInner: true
      });

      let offset: string | undefined, limit = 4;
      const initial = Math.min(voters, limit);
      list.style.minHeight = initial * 48 + 'px';

      const load = async() => {
        if(answer._ !== 'pollAnswer') return;

        const votesList = await this.managers.appPollsManager.getVotes(
          message,
          answer.option,
          offset,
          limit
        );

        const elements = votesList.votes.map((vote) => {
          const {dom} = hotReloadGuard.appDialogsManager.addDialogNew({
            peerId: getPeerId(vote.peer),
            container: false,
            rippleEnabled: false,
            meAsSaved: false,
            avatarSize: 'small',
            withStories: false,
            wrapOptions: {
              middleware: this.middlewareHelper.get()
            },
            dontSetActive: true
          });
          dom.lastMessageSpan.parentElement?.remove();
          const {dateEl, timeEl} = formatFullSentTimeRaw(vote.date);
          dom.containerEl.append((
            <span class="vote-time-container disable-hover">
              <span class="vote-time-title secondary">{dateEl}</span>
              <span class="vote-time-subtitle primary-text">{timeEl}</span>
            </span>
          ) as HTMLElement);
          return dom.containerEl;
        });

        setLoader((value) => {
          limit = 20;
          if(!(offset = votesList.next_offset)) {
            value.loadMore = undefined;
          }

          list.append(...elements);
          value.rendered.push(...elements);
          value.left = votesList.count - value.rendered.length;
          return value;
        });
      };

      const [loader, setLoader] = createLoadableList({loadMore: load, left: voters - initial});
      // Keep the first page reachable after a failed request, even for short lists.
      loader().loadMore?.().catch(() => setLoader({...loader(), left: voters}));

      return (
        <Section
          name={answerTitle}
          nameRight={answerPercents}
        >
          {list}
          <Show when={!!loader().loadMore && loader().left > 0}>
            <MoreButton
              count={loader().left}
              callback={() => loader().loadMore?.()}
            />
          </Show>
        </Section>
      );
    });

    const questionText = wrapTextWithEntities(poll.poll.question);
    const questionFragment = wrapRichText(questionText.text, {
      entities: questionText.entities,
      middleware: this.middlewareHelper.get()
    });

    const div = document.createElement('div');
    div.classList.add('poll-results');
    this.scrollable.append(div);

    this.dispose = render(() => (
      <>
        <h3 dir="auto">{questionFragment}</h3>
        {untrack(getSections)}
      </>
    ), div);
  }

  onCloseAfterTimeout() {
    super.onCloseAfterTimeout();
    this.dispose();
  }
}
