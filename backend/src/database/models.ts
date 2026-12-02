import mongoose from 'mongoose';
import { Logger } from '../common/logger';

const logger = new Logger('Database');
import { User, UserSchema, UserDocument } from './schemas/user.schema';
import { StudentProfile, StudentProfileSchema, StudentProfileDocument } from './schemas/student-profile.schema';
import { MentorProfile, MentorProfileSchema, MentorProfileDocument } from './schemas/mentor-profile.schema';
import { AlumniVerification, AlumniVerificationSchema, AlumniVerificationDocument } from './schemas/alumni-verification.schema';
import { Availability, AvailabilitySchema, AvailabilityDocument } from './schemas/availability.schema';
import { MentorLeave, MentorLeaveSchema, MentorLeaveDocument } from './schemas/mentor-leave.schema';
import { CalendarNote, CalendarNoteSchema, CalendarNoteDocument } from './schemas/calendar-note.schema';
import { MentorshipRequest, MentorshipRequestSchema, MentorshipRequestDocument } from './schemas/mentorship-request.schema';
import { Mentorship, MentorshipSchema, MentorshipDocument } from './schemas/mentorship.schema';
import { Session, SessionSchema, SessionDocument } from './schemas/session.schema';
import { Goal, GoalSchema, GoalDocument } from './schemas/goal.schema';
import { ActionItem, ActionItemSchema, ActionItemDocument } from './schemas/action-item.schema';
import { Conversation, ConversationSchema, ConversationDocument } from './schemas/conversation.schema';
import { Message, MessageSchema, MessageDocument } from './schemas/message.schema';
import { Notification, NotificationSchema, NotificationDocument } from './schemas/notification.schema';
import { Feedback, FeedbackSchema, FeedbackDocument } from './schemas/feedback.schema';
import { EngagementLog, EngagementLogSchema, EngagementLogDocument } from './schemas/engagement-log.schema';
import { SystemConfig, SystemConfigSchema, SystemConfigDocument } from './schemas/system-config.schema';
import { AuditLog, AuditLogSchema, AuditLogDocument } from './schemas/audit-log.schema';
import { CalendarIntegration, CalendarIntegrationSchema, CalendarIntegrationDocument } from './schemas/calendar-integration.schema';
import { Skill, SkillSchema, SkillDocument } from './schemas/skill.schema';
import { Industry, IndustrySchema, IndustryDocument } from './schemas/industry.schema';
import { CareerGoal, CareerGoalSchema, CareerGoalDocument } from './schemas/career-goal.schema';
import { MentoringArea, MentoringAreaSchema, MentoringAreaDocument } from './schemas/mentoring-area.schema';
import { Opportunity, OpportunitySchema, OpportunityDocument } from './schemas/opportunity.schema';
import { OpportunityApplication, OpportunityApplicationSchema, OpportunityApplicationDocument } from './schemas/opportunity-application.schema';
import { PlacementApplication, PlacementApplicationSchema, PlacementApplicationDocument } from './schemas/placement-application.schema';
import { Programme, ProgrammeSchema, ProgrammeDocument } from './schemas/programme.schema';
import { ProgrammeEnrolment, ProgrammeEnrolmentSchema, ProgrammeEnrolmentDocument } from './schemas/programme-enrolment.schema';
import { Talk, TalkSchema, TalkDocument } from './schemas/talk.schema';
import { TalkRsvp, TalkRsvpSchema, TalkRsvpDocument } from './schemas/talk-rsvp.schema';
import { TalkMessage, TalkMessageSchema, TalkMessageDocument } from './schemas/talk-message.schema';
import { Kudos, KudosSchema, KudosDocument } from './schemas/kudos.schema';
import { QaQuestion, QaQuestionSchema, QaQuestionDocument } from './schemas/qa-question.schema';
import { QaAnswer, QaAnswerSchema, QaAnswerDocument } from './schemas/qa-answer.schema';
import { QaHelpfulVote, QaHelpfulVoteSchema, QaHelpfulVoteDocument } from './schemas/qa-helpful-vote.schema';
import { SessionBrief, SessionBriefSchema, SessionBriefDocument } from './schemas/session-brief.schema';
import { SessionWrapUp, SessionWrapUpSchema, SessionWrapUpDocument } from './schemas/session-wrapup.schema';
import { SessionScorecard, SessionScorecardSchema, SessionScorecardDocument } from './schemas/session-scorecard.schema';
import { SkillRoadmap, SkillRoadmapSchema, SkillRoadmapDocument } from './schemas/skill-roadmap.schema';

/**
 * Central mongoose model registry — replaces @nestjs/mongoose's
 * MongooseModule.forFeature(...) + @InjectModel(...) wiring.
 */
export const UserModel = mongoose.model<User>('User', UserSchema);
export const StudentProfileModel = mongoose.model<StudentProfile>('StudentProfile', StudentProfileSchema);
export const MentorProfileModel = mongoose.model<MentorProfile>('MentorProfile', MentorProfileSchema);
export const AlumniVerificationModel = mongoose.model<AlumniVerification>('AlumniVerification', AlumniVerificationSchema);
export const AvailabilityModel = mongoose.model<Availability>('Availability', AvailabilitySchema);
export const MentorLeaveModel = mongoose.model<MentorLeave>('MentorLeave', MentorLeaveSchema);
export const CalendarNoteModel = mongoose.model<CalendarNote>('CalendarNote', CalendarNoteSchema);
export const MentorshipRequestModel = mongoose.model<MentorshipRequest>('MentorshipRequest', MentorshipRequestSchema);
export const MentorshipModel = mongoose.model<Mentorship>('Mentorship', MentorshipSchema);
export const SessionModel = mongoose.model<Session>('Session', SessionSchema);
export const GoalModel = mongoose.model<Goal>('Goal', GoalSchema);
export const ActionItemModel = mongoose.model<ActionItem>('ActionItem', ActionItemSchema);
export const ConversationModel = mongoose.model<Conversation>('Conversation', ConversationSchema);
export const MessageModel = mongoose.model<Message>('Message', MessageSchema);
export const NotificationModel = mongoose.model<Notification>('Notification', NotificationSchema);
export const FeedbackModel = mongoose.model<Feedback>('Feedback', FeedbackSchema);
export const EngagementLogModel = mongoose.model<EngagementLog>('EngagementLog', EngagementLogSchema);
export const SystemConfigModel = mongoose.model<SystemConfig>('SystemConfig', SystemConfigSchema);
export const AuditLogModel = mongoose.model<AuditLog>('AuditLog', AuditLogSchema);
export const CalendarIntegrationModel = mongoose.model<CalendarIntegration>('CalendarIntegration', CalendarIntegrationSchema);
export const SkillModel = mongoose.model<Skill>('Skill', SkillSchema);
export const IndustryModel = mongoose.model<Industry>('Industry', IndustrySchema);
export const CareerGoalModel = mongoose.model<CareerGoal>('CareerGoal', CareerGoalSchema);
export const MentoringAreaModel = mongoose.model<MentoringArea>('MentoringArea', MentoringAreaSchema);
export const OpportunityModel = mongoose.model<Opportunity>('Opportunity', OpportunitySchema);
export const OpportunityApplicationModel = mongoose.model<OpportunityApplication>('OpportunityApplication', OpportunityApplicationSchema);
export const PlacementApplicationModel = mongoose.model<PlacementApplication>('PlacementApplication', PlacementApplicationSchema);
export const ProgrammeModel = mongoose.model<Programme>('Programme', ProgrammeSchema);
export const ProgrammeEnrolmentModel = mongoose.model<ProgrammeEnrolment>('ProgrammeEnrolment', ProgrammeEnrolmentSchema);
export const TalkModel = mongoose.model<Talk>('Talk', TalkSchema);
export const TalkRsvpModel = mongoose.model<TalkRsvp>('TalkRsvp', TalkRsvpSchema);
export const TalkMessageModel = mongoose.model<TalkMessage>('TalkMessage', TalkMessageSchema);
export const KudosModel = mongoose.model<Kudos>('Kudos', KudosSchema);
export const QaQuestionModel = mongoose.model<QaQuestion>('QaQuestion', QaQuestionSchema);
export const QaAnswerModel = mongoose.model<QaAnswer>('QaAnswer', QaAnswerSchema);
export const QaHelpfulVoteModel = mongoose.model<QaHelpfulVote>('QaHelpfulVote', QaHelpfulVoteSchema);
export const SessionBriefModel = mongoose.model<SessionBrief>('SessionBrief', SessionBriefSchema);
export const SessionWrapUpModel = mongoose.model<SessionWrapUp>('SessionWrapUp', SessionWrapUpSchema);
export const SessionScorecardModel = mongoose.model<SessionScorecard>('SessionScorecard', SessionScorecardSchema);
export const SkillRoadmapModel = mongoose.model<SkillRoadmap>('SkillRoadmap', SkillRoadmapSchema);

export async function connectDatabase(): Promise<void> {
  const uri = process.env.DATABASE_URL || 'mongodb://localhost:27017/mentorconnect';
  await mongoose.connect(uri);
  logger.log(`MongoDB connected (database: ${mongoose.connection.name})`);
}
