export interface Greeting {
  id: string;
  title: string;
  subtitle: string;
}

const formatTitle = (template: string, firstName: string | null): string => {
  if (!firstName) {
    // If no first name, replace ", {firstName}" or " {firstName}" intelligently
    let result = template.replace(/,\s*\{firstName\}/g, '');
    result = result.replace(/\s*\{firstName\}\s*/g, ' ');
    // Fix punctuation if needed, e.g., "Where shall we start?"
    result = result.replace(/\s+\?/g, '?');
    result = result.replace(/\s+!/g, '!');
    return result.trim();
  }
  return template.replace(/\{firstName\}/g, firstName);
};

export class GreetingManager {
  private static readonly FIRST_LAUNCH_KEY = 'adi_ai_first_launch_done';
  private static readonly LAST_GREETING_KEY = 'adi_ai_last_greeting_id';
  
  // Cache the greeting per session so it doesn't change on re-renders
  private static sessionGreeting: Greeting | null = null;

  static resetSessionGreeting(): void {
    this.sessionGreeting = null;
  }

  static setFirstTimeWelcomeGreeting(): Greeting {
    const firstLaunchGreeting: Greeting = {
      id: '12',
      title: 'Welcome to Adi AI',
      subtitle: 'An Advanced Digital Intelligence powered by Artificial Intelligence.'
    };
    this.sessionGreeting = firstLaunchGreeting;
    if (typeof window !== 'undefined') {
      localStorage.setItem(this.FIRST_LAUNCH_KEY, 'true');
    }
    return firstLaunchGreeting;
  }

  static getGreeting(firstName: string | null = null): Greeting {
    if (this.sessionGreeting) {
      // Re-format just in case firstName changed during the session, 
      // but keep the same greeting template.
      return {
        ...this.sessionGreeting,
        title: formatTitle(this.sessionGreeting.title, firstName)
      };
    }

    const isFirstLaunch = typeof window !== 'undefined' && !localStorage.getItem(this.FIRST_LAUNCH_KEY);

    if (isFirstLaunch) {
      return this.setFirstTimeWelcomeGreeting();
    }

    const hour = new Date().getHours();
    let timeGreetingTitle = 'Good Evening, {firstName}';
    if (hour >= 5 && hour < 12) {
      timeGreetingTitle = 'Good Morning, {firstName}';
    } else if (hour >= 12 && hour < 17) {
      timeGreetingTitle = 'Good Afternoon, {firstName}';
    }

    const allGreetings = [
      { id: '1', title: 'Hello, {firstName}', subtitle: 'How can I help you?' },
      { id: '2', title: 'It\'s nice to meet you, {firstName}', subtitle: 'How can I help you today?' },
      { id: '3', title: timeGreetingTitle, subtitle: 'How can I assist you today?' },
      { id: '4', title: 'It\'s your time, {firstName}', subtitle: 'Ask whatever you want.' },
      { id: '5', title: 'Where shall we start, {firstName}?', subtitle: 'I\'m ready whenever you are.' },
      { id: '6', title: 'It\'s great to see you again, {firstName}', subtitle: 'What can I help you with?' },
      { id: '7', title: 'Welcome back, {firstName}', subtitle: 'What would you like to work on?' },
      { id: '8', title: 'Hello, {firstName}', subtitle: 'Let\'s create something amazing.' },
      { id: '9', title: 'Ready when you are', subtitle: 'Tell me what you need.' },
      { id: '10', title: 'Welcome here, {firstName}', subtitle: 'What\'s on your mind?' },
      { id: '11', title: 'Hello, {firstName}', subtitle: 'Let\'s build something extraordinary.' },
      { id: '13', title: 'Your Adi Pro Workspace, {firstName}', subtitle: 'How can I assist you today?' },
      { id: '14', title: 'Good to see you, {firstName}!', subtitle: 'What can I help you with?' },
      { id: '15', title: 'Hi, {firstName}!', subtitle: 'How can I assist you today?' },
      { id: '16', title: 'What brings you here, {firstName}?', subtitle: 'How can I help you today?' },
    ];

    let lastGreetingId = null;
    if (typeof window !== 'undefined') {
      lastGreetingId = localStorage.getItem(this.LAST_GREETING_KEY);
    }

    // Filter out the last greeting if possible
    let availableGreetings = allGreetings.filter(g => g.id !== lastGreetingId);
    if (availableGreetings.length === 0) {
      availableGreetings = allGreetings; // Fallback just in case
    }

    const randomIndex = Math.floor(Math.random() * availableGreetings.length);
    const selectedGreeting = availableGreetings[randomIndex];

    if (typeof window !== 'undefined') {
      localStorage.setItem(this.LAST_GREETING_KEY, selectedGreeting.id);
    }

    this.sessionGreeting = { ...selectedGreeting };

    return {
      ...selectedGreeting,
      title: formatTitle(selectedGreeting.title, firstName)
    };
  }
}
